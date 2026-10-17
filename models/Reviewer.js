const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const reviewerSchema = mongoose.Schema(
  {
    employeeId: {
      type: String,
      unique: true,
      sparse: true,
    },
    name: {
      type: String,
      required: [true, 'Please add a name'],
    },
    // Optional since sign-up moved to mobile OTP; unique only when present (see index below).
    email: {
      type: String,
      default: undefined,
    },
    mobileNumber: {
      type: String,
      unique: true,
      sparse: true,
    },
    password: {
      type: String,
      required: [true, 'Please add a password'],
    },
    role: {
      type: String,
      default: 'Senior Authenticator',
    },
    department: {
      type: String,
      default: 'Appraisal & Valuation',
    },
    // Was defaulted to 'New Delhi HQ', which labelled every applicant as being
    // in Delhi. It is now "City, State" from the sign-up form, or empty.
    location: {
      type: String,
      default: '',
    },
    city: {
      type: String,
      default: '',
    },
    state: {
      type: String,
      default: '',
    },
    address: {
      type: String,
      default: '',
    },
    avatarUrl: {
      type: String,
      default: '',
    },
    status: {
      type: String,
      enum: ['pending', 'active', 'inactive', 'suspended', 'rejected'],
      default: 'pending',
    }
  },
  {
    timestamps: true,
  }
);

// Match user entered password to hashed password in database
reviewerSchema.methods.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

// Encrypt password using bcrypt
reviewerSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: 'string' } } });

reviewerSchema.pre('save', async function () {
  if (!this.isModified('password')) {
    return;
  }

  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

const Reviewer = mongoose.model('Reviewer', reviewerSchema);

module.exports = Reviewer;
