# Security standard (security-reviewer)

Authorities: OWASP ASVS 5.0.0 — https://github.com/OWASP/ASVS/tree/v5.0.0 ;
OWASP Top 10 — https://owasp.org/Top10/ ; OWASP Cheat Sheet Series ASVS index — https://cheatsheetseries.owasp.org/IndexASVS.html.
Last reviewed: 2026-12-12. Cite full requirement IDs from the ASVS 5.0.0 CSV/PDF in findings.

## Target levels

| Component | ASVS level |
| --- | --- |
| Static public site, downloads, embeds | Level 1 |
| Search API | Level 2 |
| Review-queue admin, data-intake upload, CI/CD and AWS access | Level 2 |

## ASVS 5.0 chapters to check, by area

| Area | Chapters |
| --- | --- |
| Templates and page output | V1 Encoding and Sanitization, V3 Web Frontend Security (CSP, headers) |
| Intake template and imports | V2 Validation and Business Logic, V5 File Handling |
| Search API | V4 API and Web Service, V2, V16 Security Logging and Error Handling |
| Review admin | V6 Authentication, V7 Session Management, V8 Authorization, V10 OAuth and OIDC (SSO) |
| Infra and CI | V13 Configuration (secrets, least privilege), V12 Secure Communication, V14 Data Protection |

## Always check

- [ ] **SEC-1** No secrets, keys or tokens in the repo, workflows or logs.
- [ ] **SEC-2** Release values are HTML-escaped in every template; embeds can't inject script.
- [ ] **SEC-3** Uploaded CSVs are size-limited, type-checked and parsed without executing formulas; downloads are safe against CSV formula injection.
- [ ] **SEC-4** IAM roles are scoped to the one bucket, distribution, repo and branch they need.
- [ ] **SEC-5** Nothing private becomes public: buckets stay private, the admin stays off the public internet.
- [ ] **SEC-6** Security headers set at CloudFront: CSP, HSTS, X-Content-Type-Options, Referrer-Policy.
- [ ] **SEC-7** Third-party GitHub Actions are pinned to a commit SHA.
