const crypto = require('crypto');

/**
 * Bank details for withdrawals: Indian-format validation, AES-256-GCM
 * encryption at rest, and masking for every response.
 *
 * The key comes from BANK_DATA_KEY (32 bytes, hex or base64). Without it the
 * server refuses to store account numbers rather than writing them in clear.
 * Only last-four digits ever leave the server except on the admin payout
 * detail view, which needs the full number to make the transfer.
 */

const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT = /^\d{9,18}$/;

function keyFromEnv() {
  const raw = process.env.BANK_DATA_KEY || '';
  if (!raw) return null;
  const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  return buf.length === 32 ? buf : null;
}

function isConfigured() {
  return Boolean(keyFromEnv());
}

function encrypt(plain) {
  const key = keyFromEnv();
  if (!key) {
    const error = new Error('Bank details cannot be stored: BANK_DATA_KEY (32-byte key) is not configured on the backend');
    error.status = 503;
    throw error;
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${data.toString('base64')}`;
}

function decrypt(token) {
  const key = keyFromEnv();
  if (!key || !token) return '';
  const [version, iv, tag, data] = String(token).split(':');
  if (version !== 'v1') return '';
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}

function maskAccount(last4) {
  return last4 ? `XXXXXX${last4}` : '';
}

/**
 * Validates the withdrawal form's bank fields. Returns { error } or
 * { value: { accountHolder, accountNumber, ifsc, bankName } }.
 */
function validateBankInput(body) {
  const accountHolder = String(body.accountHolder || '').trim().replace(/\s+/g, ' ');
  const accountNumber = String(body.accountNumber || '').replace(/\s/g, '');
  const confirmAccountNumber = String(body.confirmAccountNumber || '').replace(/\s/g, '');
  const ifsc = String(body.ifsc || '').trim().toUpperCase();
  const bankName = String(body.bankName || '').trim().slice(0, 80);

  if (accountHolder.length < 3 || accountHolder.length > 100 || !/^[A-Za-z .'-]+$/.test(accountHolder)) {
    return { error: 'Enter the account holder name as it appears on the bank account' };
  }
  if (!ACCOUNT.test(accountNumber)) return { error: 'Bank account numbers are 9 to 18 digits' };
  if (accountNumber !== confirmAccountNumber) return { error: 'The account numbers do not match' };
  if (!IFSC.test(ifsc)) return { error: 'Enter a valid IFSC code (e.g. HDFC0001234)' };
  return { value: { accountHolder, accountNumber, ifsc, bankName } };
}

/** What is stored on a withdrawal request: the number encrypted, the rest masked/plain. */
function sealBank({ accountHolder, accountNumber, ifsc, bankName }) {
  return {
    accountHolder,
    accountNumberEncrypted: encrypt(accountNumber),
    accountLast4: accountNumber.slice(-4),
    ifsc,
    bankName,
  };
}

function publicBank(bank) {
  if (!bank) return null;
  return {
    accountHolder: bank.accountHolder,
    accountMasked: maskAccount(bank.accountLast4),
    ifsc: bank.ifsc,
    bankName: bank.bankName,
  };
}

module.exports = { IFSC, isConfigured, encrypt, decrypt, maskAccount, validateBankInput, sealBank, publicBank };
