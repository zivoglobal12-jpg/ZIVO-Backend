/**
 * Buyer signup requires the 6-digit code emailed to the signup address.
 *
 * Runs against a throwaway in-memory MongoDB (mongodb-memory-server). SMTP is
 * left unset and OTP_DEV_MODE is on, so the code is printed to the console,
 * where the test reads it.
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

process.env.JWT_SECRET = 'test-secret';
process.env.NODE_ENV = 'test';
process.env.OTP_DEV_MODE = 'true';
delete process.env.SMTP_HOST;

const { MongoMemoryServer } = require('mongodb-memory-server');
const Buyer = require('../models/Buyer');
const { sendSignupCode, registerBuyer } = require('../controllers/buyerAuthController');

let mongo;

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await mongoose.connection.db.dropDatabase();
});

/** Calls an Express handler with a JSON body and resolves with { status, body }. */
function call(handler, body) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        resolve({ status: this.statusCode, body: payload });
        return this;
      },
    };
    handler({ body }, res);
  });
}

/** Runs sendSignupCode and returns the code the dev mailer printed. */
async function sendAndCapture(body) {
  const original = console.log;
  let code = null;
  console.log = (line, ...rest) => {
    const match = /\[email-otp-dev\].*: (\d{6})$/.exec(String(line));
    if (match) code = match[1];
    else original(line, ...rest);
  };
  try {
    const result = await call(sendSignupCode, body);
    return { result, code };
  } finally {
    console.log = original;
  }
}

const SIGNUP = { name: 'Asha Verma', email: 'Asha@Example.com', password: 'secret123' };

test('register without a code creates no account', async () => {
  const { status } = await call(registerBuyer, SIGNUP);
  assert.equal(status, 400);
  assert.equal(await Buyer.countDocuments(), 0);
});

test('register with a wrong code creates no account', async () => {
  const { code } = await sendAndCapture(SIGNUP);
  assert.match(code, /^\d{6}$/);
  const wrong = code === '000000' ? '111111' : '000000';
  const { status, body } = await call(registerBuyer, { ...SIGNUP, code: wrong });
  assert.equal(status, 400);
  assert.match(body.message, /incorrect/i);
  assert.equal(await Buyer.countDocuments(), 0);
});

test('the emailed code creates the account once, then is used up', async () => {
  const { result, code } = await sendAndCapture(SIGNUP);
  assert.equal(result.status, 200);

  const created = await call(registerBuyer, { ...SIGNUP, code });
  assert.equal(created.status, 201);
  assert.equal(created.body.data.email, 'asha@example.com');
  assert.ok(created.body.data.token);
  assert.equal(await Buyer.countDocuments(), 1);

  // Same code again: the email is now taken, so no second account.
  const again = await call(registerBuyer, { ...SIGNUP, code });
  assert.equal(again.status, 400);
  assert.equal(await Buyer.countDocuments(), 1);
});

test('no code is sent for an email that already has an account', async () => {
  await Buyer.create({ name: 'Existing', email: 'asha@example.com', password: 'secret123' });
  const { result, code } = await sendAndCapture(SIGNUP);
  assert.equal(result.status, 400);
  assert.equal(code, null);
});

test('a password-reset code cannot be used to sign up', async () => {
  const { sendEmailCode } = require('../utils/emailOtp');
  const original = console.log;
  let code = null;
  console.log = (line) => {
    const match = /: (\d{6})$/.exec(String(line));
    if (match) code = match[1];
  };
  try {
    await sendEmailCode('asha@example.com', 'buyer_password_reset', { subject: 's', heading: 'h', line: 'l' });
  } finally {
    console.log = original;
  }
  const { status } = await call(registerBuyer, { ...SIGNUP, code });
  assert.equal(status, 400);
  assert.equal(await Buyer.countDocuments(), 0);
});
