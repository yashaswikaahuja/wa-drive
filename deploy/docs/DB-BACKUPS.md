# Database backups and restore

Nightly, encrypted, offsite backups of the production Postgres on the AWS box, and how to restore
them.

## At a glance
```
  WHAT      pg_dump -Fc of the cybercontrol database, encrypted with gpg (AES256)
  WHERE     one or both of:
            - owner PC (self-hosted runner): var BACKUP_LOCAL_DIR, currently
              /mnt/c/Users/yasha/CyberControl-backups = C:\Users\yasha\CyberControl-backups
            - s3://cybercontrol-db-backups-<aws account id>/nightly/YYYY/MM/ (region ap-south-1),
              when the BACKUP_AWS_* secrets are set
  WHEN      02:00 IST nightly (GitHub Actions schedule, may start late) + on demand
  CHECK     every dump is restored into a throwaway Postgres before it is kept; a failed restore
            fails the run and nothing is saved
  RETENTION 35 days (owner PC: the workflow deletes older files; S3: lifecycle rule on nightly/)
  WORKFLOW  .github/workflows/aws-mvp-db-backup.yml
  KEY       secret BACKUP_PASSPHRASE. Without it no backup can be decrypted.
  AWS KEY   secrets BACKUP_AWS_ACCESS_KEY_ID / _SECRET_ACCESS_KEY (IAM user cybercontrol-db-backup,
            can only put and get objects under nightly/)
```

The copy on the owner PC only happens while `CC_RUNNER=cc-local` and the PC is on: a scheduled run
waits in the queue while the PC is off. It is a single disk, so add the S3 copy as well when you
can.

## How it works
```
 GitHub runner                                   AWS box 44.219.62.198
 ─────────────                                   ─────────────────────
 ssh ──────────────────────────────────────────► docker compose exec postgres pg_dump -Fc
 db.dump ◄───────────────────────────────────────┘
   │
   ├─► pg_restore into a pgvector/pgvector:pg15 service container
   │     row checks: ≥20 tables, ≥1 workspace, ≥1 user
   ├─► gpg --symmetric AES256 (BACKUP_PASSPHRASE)
   ├─► cp → $BACKUP_LOCAL_DIR/cybercontrol-<UTC timestamp>.dump.gpg   (self-hosted runner only)
   └─► aws s3 cp → s3://<bucket>/nightly/YYYY/MM/cybercontrol-<UTC timestamp>.dump.gpg
```

The dump never touches the box's disk and is not stored by GitHub (no artifact). Only the encrypted
file is kept. The runner deletes the plain and encrypted files in its workspace when the run ends,
also when a step fails (the *Remove dump files* step always runs). That matters on the self-hosted
runner, which keeps its workspace between jobs.

The run summary shows where the backup went, the dump size and the restored row counts (counts
only, no data).

### Runner requirements
The job runs where `CC_RUNNER` points (deploy/docs/SELF-HOSTED-RUNNER.md). It needs Docker (for the
restore service container), `gpg`, `shred` and `ssh`. If the runner has no `aws` command, the job
runs the AWS CLI from the `amazon/aws-cli` image, pinned by digest in the workflow.

## One-time setup
1. **Passphrase.** Generate one and save it in your password manager first:
   ```bash
   openssl rand -base64 32
   ```
   Add it as the repository secret `BACKUP_PASSPHRASE` (at least 20 characters).
2. **Destination.** At least one of:
   - **Owner PC.** With `CC_RUNNER=cc-local` (SELF-HOSTED-RUNNER.md), set
     `gh variable set BACKUP_LOCAL_DIR --body /mnt/c/Users/yasha/CyberControl-backups`.
     The path is inside the runner's WSL; `/mnt/c/...` lands on the Windows disk.
   - **S3**, step 3.
3. **S3 bucket and backup key (admin, once, optional).** The workflow's key can only write and read objects, so
   a leaked key cannot delete backups or shorten their expiry. An admin creates the rest
   (AWS CLI logged in as an account admin; `$b` = bucket name):
   ```bash
   acct=$(aws sts get-caller-identity --query Account --output text)
   b=cybercontrol-db-backups-$acct; r=ap-south-1
   aws s3api create-bucket --bucket $b --region $r --create-bucket-configuration LocationConstraint=$r
   aws s3api put-public-access-block --bucket $b --public-access-block-configuration \
     BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
   aws s3api put-bucket-encryption --bucket $b --server-side-encryption-configuration \
     '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
   aws s3api put-bucket-lifecycle-configuration --bucket $b --lifecycle-configuration \
     '{"Rules":[{"ID":"expire-nightly","Status":"Enabled","Filter":{"Prefix":"nightly/"},"Expiration":{"Days":35}}]}'
   aws iam create-user --user-name cybercontrol-db-backup
   aws iam put-user-policy --user-name cybercontrol-db-backup --policy-name db-backup-write \
     --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[
       {\"Effect\":\"Allow\",\"Action\":\"s3:ListBucket\",\"Resource\":\"arn:aws:s3:::$b\"},
       {\"Effect\":\"Allow\",\"Action\":[\"s3:PutObject\",\"s3:GetObject\"],\"Resource\":\"arn:aws:s3:::$b/nightly/*\"}]}"
   aws iam create-access-key --user-name cybercontrol-db-backup   # → the two secrets below
   ```
   Add the key as the repository secrets `BACKUP_AWS_ACCESS_KEY_ID` and
   `BACKUP_AWS_SECRET_ACCESS_KEY`. Do not reuse `AWS_ACCESS_KEY_ID`: that is the SES mail user.
   To change retention, re-run the lifecycle command with a new `Days` value.
4. **Optional repo variables.** `BACKUP_S3_BUCKET` (default `cybercontrol-db-backups-<account>`),
   `BACKUP_S3_REGION` (default `ap-south-1`).
5. Run it once by hand: Actions → *AWS MVP database backup* → Run workflow. Check that the summary
   lists the saved file or S3 object and sensible row counts.

## Is it running?
- Actions → *AWS MVP database backup*: the last run should be green and less than a day old.
- A failed scheduled run makes GitHub email the person who last edited the `cron:` line of the
  workflow. Keep that person's GitHub notification email working.
- Owner PC: `Get-ChildItem C:\Users\yasha\CyberControl-backups | Sort-Object LastWriteTime | Select-Object -Last 3`
- From a machine with AWS access:
  ```bash
  aws s3 ls s3://cybercontrol-db-backups-<account>/nightly/ --recursive | tail
  ```

## Restore

### 1. Get and decrypt
From the owner PC, in WSL (`wsl -d Ubuntu`), copy the newest file out of the backup folder:
```bash
cp "$(ls -t /mnt/c/Users/yasha/CyberControl-backups/cybercontrol-*.dump.gpg | head -1)" ~/
```
or from S3:
```bash
aws s3 cp s3://cybercontrol-db-backups-<account>/nightly/2026/12/cybercontrol-<ts>.dump.gpg .
```
Then decrypt (gpg asks for the passphrase):
```bash
gpg -o cybercontrol.dump -d cybercontrol-<ts>.dump.gpg
head -c 5 cybercontrol.dump   # must print PGDMP
```
The decrypted file contains customer data. Keep it off shared machines and delete it when done.

### 2. Restore into a throwaway database first
```bash
docker run -d --name restore -e POSTGRES_PASSWORD=x pgvector/pgvector:pg15
docker cp cybercontrol.dump restore:/tmp/db.dump
docker exec restore createdb -U postgres cybercontrol_restore
docker exec restore pg_restore -U postgres -d cybercontrol_restore --no-owner --no-acl /tmp/db.dump
docker exec restore psql -U postgres -d cybercontrol_restore -c \
  "SELECT 'workspaces', count(*) FROM workspaces
   UNION ALL SELECT 'users', count(*) FROM users
   UNION ALL SELECT 'profiles', count(*) FROM profiles
   UNION ALL SELECT 'drive_files', count(*) FROM drive_files;"
```

### 3. Disaster recovery on the AWS box
> Destructive. Only when the live database is lost or corrupt. If it still starts, take a fresh dump
> first (run the workflow, or the `pg_dump` line from it).

```bash
scp cybercontrol.dump ubuntu@44.219.62.198:/tmp/
ssh ubuntu@44.219.62.198
cd /opt/cybercontrol-docker
sudo docker compose stop backend extension-service whatsapp-service
sudo docker compose cp /tmp/cybercontrol.dump postgres:/tmp/db.dump
# --clean --if-exists drops and recreates every object from the dump in the existing database.
sudo docker compose exec -T postgres sh -c \
  'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner /tmp/db.dump'
sudo docker compose exec -T postgres rm -f /tmp/db.dump
sudo docker compose up -d backend extension-service whatsapp-service
shred -u /tmp/cybercontrol.dump
curl -fsS https://api.cybercontrol.fun/api/health
```
Data written after the dump was taken is lost (up to 24 hours).

## Rotating the passphrase
Old backups stay encrypted with the old passphrase. Keep the old one in the password manager until
the last object made with it has expired (35 days), then delete it.

## Limits
- **Up to 24 hours of data loss.** One dump per night. Tighter recovery needs WAL archiving
  (point-in-time recovery), which is a larger change.
- **GitHub schedules can start late or be skipped** when GitHub is busy. The restore check and the
  failure email catch broken backups, not missing runs. Look at the last run date now and then.
- **WhatsApp sessions** (`wa_auth_*` tables) are in the dump, but a restored session may still need
  a new QR scan if WhatsApp has rotated keys since.
- **Volumes outside Postgres** (`ext_data`, `wa_sessions`, resolver session, Caddy certificates) are
  not backed up. Caddy re-issues certificates by itself; the resolver needs a new QR scan.

## History
Until the move to AWS, a cron job on the GCP app VM (`deploy/scripts/db-backup.sh`) uploaded gzip
dumps to `gs://cybercontrol-db-backups`. That script reads `backend.env` and reaches Postgres over
the tailnet, so it does not work on the AWS box. It is kept only for the GCP layout.
