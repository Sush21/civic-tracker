// Lambda entry point. Uses only the AWS SDK built into the nodejs22.x runtime.
import { DynamoDBClient, PutItemCommand, UpdateItemCommand } from '@aws-sdk/client-dynamodb';
import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { GetParametersCommand, SSMClient } from '@aws-sdk/client-ssm';
import { makeHandler, parseOrigins } from './feedback.mjs';

const {
  FEEDBACK_TABLE, LIMITS_TABLE, SALT_PARAMETER, ORIGIN_SECRET_PARAMETER,
  FROM_ADDRESS, FORWARD_TO, CONFIGURATION_SET, ALLOWED_ORIGINS,
  NOTIFY_DAILY_LIMIT, DAILY_LIMIT,
} = process.env;

const dynamodb = new DynamoDBClient({});
const ses = new SESv2Client({});
const ssm = new SSMClient({});

// Read once per container. A failed read is not cached, so the next request tries again.
let secrets;
const getSecrets = () => {
  secrets ??= ssm.send(new GetParametersCommand({ Names: [SALT_PARAMETER, ORIGIN_SECRET_PARAMETER], WithDecryption: true }))
    .then(({ Parameters = [], InvalidParameters = [] }) => {
      const value = (name) => Parameters.find((p) => p.Name === name)?.Value;
      if (InvalidParameters.length || !value(SALT_PARAMETER) || !value(ORIGIN_SECRET_PARAMETER)) {
        throw Object.assign(new Error('missing parameter'), { name: 'MissingParameter' });
      }
      return { salt: value(SALT_PARAMETER), originSecret: value(ORIGIN_SECRET_PARAMETER) };
    })
    .catch((e) => { secrets = undefined; throw e; });
  return secrets;
};

const s = (value) => ({ S: value });

export const handler = makeHandler({
  allowedOrigins: parseOrigins(ALLOWED_ORIGINS),
  // Set in 60-feedback; a missing or invalid value stops the function from starting.
  notifyDailyLimit: Number(NOTIFY_DAILY_LIMIT),
  dailyLimit: Number(DAILY_LIMIT),
  getSecrets,
  countVisit: async (key, expiresAt) => {
    const out = await dynamodb.send(new UpdateItemCommand({
      TableName: LIMITS_TABLE,
      Key: { k: s(key) },
      UpdateExpression: 'ADD #n :one SET #e = if_not_exists(#e, :e)',
      ExpressionAttributeNames: { '#n': 'n', '#e': 'expiresAt' },
      ExpressionAttributeValues: { ':one': { N: '1' }, ':e': { N: String(expiresAt) } },
      ReturnValues: 'UPDATED_NEW',
    }));
    return Number(out.Attributes?.n?.N ?? 0);
  },
  store: (item) => {
    const record = {
      id: s(item.id), receivedAt: s(item.receivedAt), page: s(item.page), kind: s(item.kind),
      message: s(item.message), lang: s(item.lang), status: s(item.status), expiresAt: { N: String(item.expiresAt) },
    };
    if (item.email) record.email = s(item.email);
    return dynamodb.send(new PutItemCommand({ TableName: FEEDBACK_TABLE, Item: record, ConditionExpression: 'attribute_not_exists(id)' }));
  },
  notify: ({ subject, text, replyTo }) => ses.send(new SendEmailCommand({
    FromEmailAddress: FROM_ADDRESS,
    Destination: { ToAddresses: [FORWARD_TO] },
    ReplyToAddresses: replyTo.length ? replyTo : undefined,
    Content: { Simple: { Subject: { Data: subject, Charset: 'UTF-8' }, Body: { Text: { Data: text, Charset: 'UTF-8' } } } },
    // The forwarder's set: suppression off, so one bounce cannot stop mail to the owner.
    ConfigurationSetName: CONFIGURATION_SET,
  })),
});
