// Lambda entry point. Uses only the AWS SDK built into the nodejs22.x runtime.
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { makeHandler } from './forwarder.mjs';

const { BUCKET, PREFIX, FROM_ADDRESS, FORWARD_TO, CONFIGURATION_SET } = process.env;
const s3 = new S3Client({});
const ses = new SESv2Client({});

export const handler = makeHandler({
  fromAddress: FROM_ADDRESS,
  getMessage: async (id) => {
    const object = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: `${PREFIX}${id}` }));
    return Buffer.from(await object.Body.transformToByteArray());
  },
  // The envelope goes to FORWARD_TO; the message's own To header is left as it was.
  send: (data) => ses.send(new SendEmailCommand({
    FromEmailAddress: FROM_ADDRESS,
    Destination: { ToAddresses: [FORWARD_TO] },
    Content: { Raw: { Data: data } },
    // Its suppression is off, so one bounce cannot stop all forwarding to the owner.
    ConfigurationSetName: CONFIGURATION_SET,
  })),
});
