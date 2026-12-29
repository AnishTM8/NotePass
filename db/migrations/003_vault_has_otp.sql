-- Milestone 2.2: Track whether a vault credential has an OTP/TOTP secret configured
-- without exposing or decrypting vault.secrets during list queries.

ALTER TABLE vault.metadata
    ADD COLUMN IF NOT EXISTS has_otp BOOLEAN NOT NULL DEFAULT FALSE;
