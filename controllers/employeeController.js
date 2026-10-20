const Admin = require('../models/Admin');
const { publicCatalog, validPermissions, tabsFor } = require('../utils/adminPages');
const { sendEmailCode, verifyEmailCode, readEmailToken } = require('../utils/emailOtp');
const { normalizeIndianMobile } = require('../utils/phoneOtp');

/**
 * Employees: admin-panel accounts that see and use only the pages the main
 * admin ticked for them. Mounted at /api/admin/employees (protect + requireOwner).
 *
 * Creating one: tick pages → fill name, email, mobile, password → send a code
 * to the employee's email and enter it (proves the address) → create.
 * The employee then signs in on the normal admin login with that email and password.
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_PURPOSE = 'employee';

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function emailTaken(email, exceptId) {
  const filter = { email: new RegExp(`^${escapeRegex(email)}$`, 'i') };
  if (exceptId) filter._id = { $ne: exceptId };
  return Admin.exists(filter);
}

function serialize(admin) {
  return {
    id: String(admin._id),
    name: admin.name,
    email: admin.email,
    mobile: admin.mobile || '',
    permissions: validPermissions(admin.permissions),
    isActive: admin.isActive !== false,
    emailVerifiedAt: admin.emailVerifiedAt || null,
    lastLoginAt: admin.lastLoginAt || null,
    createdAt: admin.createdAt,
  };
}

function fail(res, status, message) {
  return res.status(status).json({ success: false, message });
}

function handle(res, error, label) {
  const status = error.status || 500;
  if (status >= 500) console.error(`[${label}]`, error);
  return fail(res, status, error.status ? error.message : 'Something went wrong. Please try again.');
}

/** GET /pages — the checklist of assignable pages. */
exports.listPages = (req, res) => {
  res.json({ success: true, data: publicCatalog() });
};

/** GET / — all employees. */
exports.listEmployees = async (req, res) => {
  try {
    const rows = await Admin.find({ role: 'employee' }).sort({ createdAt: -1 }).select('-password');
    res.json({ success: true, data: rows.map(serialize) });
  } catch (error) {
    handle(res, error, 'employees-list');
  }
};

/** POST /email-otp { email } — send a verification code to the new employee's inbox. */
exports.sendEmailOtp = async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!EMAIL.test(email)) return fail(res, 400, 'Enter a valid email address');
    if (await emailTaken(email)) return fail(res, 409, 'An admin or employee with this email already exists');
    await sendEmailCode(email, OTP_PURPOSE, {
      subject: 'Kalivo — verify your employee email',
      heading: 'Verify your email',
      line: 'Kalivo is creating an admin-panel employee account for you. Share this code with your admin to confirm your email.',
    });
    res.json({ success: true, message: `Code sent to ${email}` });
  } catch (error) {
    handle(res, error, 'employees-email-otp');
  }
};

/** POST /email-otp/verify { email, otp } → { emailToken } */
exports.verifyEmailOtp = async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!EMAIL.test(email)) return fail(res, 400, 'Enter a valid email address');
    const emailToken = await verifyEmailCode(email, OTP_PURPOSE, String(req.body.otp || '').trim());
    res.json({ success: true, message: 'Email verified', emailToken });
  } catch (error) {
    handle(res, error, 'employees-email-verify');
  }
};

function checkPassword(password) {
  if (String(password || '').length < 8) return 'The password must be at least 8 characters';
  return null;
}

/** POST / { name, email, mobile, password, permissions[], emailToken } */
exports.createEmployee = async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const mobile = normalizeIndianMobile(req.body.mobile);
    const password = String(req.body.password || '');
    const permissions = validPermissions(req.body.permissions);

    if (!permissions.length) return fail(res, 400, 'Tick at least one page for this employee');
    if (name.length < 2) return fail(res, 400, 'Name is required');
    if (!EMAIL.test(email)) return fail(res, 400, 'Enter a valid email address');
    if (!mobile) return fail(res, 400, 'Enter a valid 10-digit mobile number');
    const pwError = checkPassword(password);
    if (pwError) return fail(res, 400, pwError);
    if (readEmailToken(req.body.emailToken, OTP_PURPOSE) !== email) {
      return fail(res, 400, 'Verify the email with the OTP first');
    }
    if (await emailTaken(email)) return fail(res, 409, 'An admin or employee with this email already exists');

    const employee = await Admin.create({
      name,
      email,
      mobile,
      password,
      role: 'employee',
      permissions,
      isActive: true,
      emailVerifiedAt: new Date(),
      createdBy: req.admin._id,
    });
    res.status(201).json({ success: true, message: `Employee ${name} created`, data: serialize(employee) });
  } catch (error) {
    handle(res, error, 'employees-create');
  }
};

/** PUT /:id { name?, mobile?, permissions?, isActive?, password? } */
exports.updateEmployee = async (req, res) => {
  try {
    const employee = await Admin.findOne({ _id: req.params.id, role: 'employee' });
    if (!employee) return fail(res, 404, 'Employee not found');

    if (req.body.name !== undefined) {
      const name = String(req.body.name).trim();
      if (name.length < 2) return fail(res, 400, 'Name cannot be empty');
      employee.name = name;
    }
    if (req.body.mobile !== undefined) {
      const mobile = normalizeIndianMobile(req.body.mobile);
      if (!mobile) return fail(res, 400, 'Enter a valid 10-digit mobile number');
      employee.mobile = mobile;
    }
    if (req.body.permissions !== undefined) {
      const permissions = validPermissions(req.body.permissions);
      if (!permissions.length) return fail(res, 400, 'Tick at least one page for this employee');
      employee.permissions = permissions;
    }
    if (req.body.isActive !== undefined) employee.isActive = Boolean(req.body.isActive);
    if (req.body.password) {
      const pwError = checkPassword(req.body.password);
      if (pwError) return fail(res, 400, pwError);
      employee.password = String(req.body.password);
    }

    await employee.save();
    res.json({ success: true, message: 'Employee updated', data: serialize(employee) });
  } catch (error) {
    handle(res, error, 'employees-update');
  }
};

/** DELETE /:id */
exports.deleteEmployee = async (req, res) => {
  try {
    const result = await Admin.deleteOne({ _id: req.params.id, role: 'employee' });
    if (!result.deletedCount) return fail(res, 404, 'Employee not found');
    res.json({ success: true, message: 'Employee removed' });
  } catch (error) {
    handle(res, error, 'employees-delete');
  }
};

/** What the admin panel needs to know about a signed-in account's access. */
exports.accessFor = (admin) =>
  admin.role === 'employee'
    ? { permissions: validPermissions(admin.permissions), allowedTabs: tabsFor(admin.permissions) }
    : {};
