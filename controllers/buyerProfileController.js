const Buyer = require('../models/Buyer');

const ADDRESS_FIELDS = [
  'label',
  'recipient',
  'phone',
  'line1',
  'line2',
  'city',
  'state',
  'postalCode',
  'country',
  'isDefaultShipping',
  'isDefaultBilling',
];

// Phone is asked for here rather than at sign-up: the courier needs it for the
// delivery, and an account that never orders never has to share one.
const REQUIRED_ADDRESS_FIELDS = ['recipient', 'phone', 'line1', 'city', 'postalCode'];
const PHONE_PATTERN = /^[0-9+\-\s()]{6,20}$/;

function toAddressPayload(body) {
  const address = {};
  for (const field of ADDRESS_FIELDS) {
    if (body[field] !== undefined) address[field] = body[field];
  }
  if (address.label === undefined) address.label = 'Home';
  if (address.country === undefined || !String(address.country).trim() || address.country === 'India') address.country = 'United States';
  return address;
}

function validateAddress(address) {
  const errors = REQUIRED_ADDRESS_FIELDS.filter(
    (field) => !String(address[field] ?? '').trim()
  );
  if (errors.length) return `${errors.join(', ')} are required`;
  if (!PHONE_PATTERN.test(String(address.phone).trim())) return 'Please enter a valid phone number';
  return null;
}

function publicProfile(buyer) {
  return {
    id: String(buyer._id),
    name: buyer.name,
    email: buyer.email,
    phone: buyer.phone || '',
    avatar: buyer.avatar || '',
    newsletterOptIn: !!buyer.newsletterOptIn,
    addresses: buyer.addresses,
    savedCount: buyer.savedArtworks.length,
    cartCount: buyer.cart.length,
    createdAt: buyer.createdAt,
  };
}

/**
 * @route GET /api/buyer/profile
 */
exports.getProfile = async (req, res) => {
  try {
    const buyer = await Buyer.findById(req.buyer._id);
    if (!buyer) return res.status(404).json({ success: false, message: 'Account not found' });
    res.status(200).json({ success: true, data: publicProfile(buyer) });
  } catch (error) {
    console.error('Error fetching buyer profile:', error);
    res.status(500).json({ success: false, message: 'Failed to load profile' });
  }
};

/**
 * @desc    Update the account details a buyer may legitimately change.
 *          `email` is the login identity and `role` is deliberately not
 *          writable here — an unvalidated pass-through of the request body would
 *          let a buyer promote themselves.
 * @route   PUT /api/buyer/profile
 */
exports.updateProfile = async (req, res) => {
  try {
    const updates = {};
    if (req.body.name !== undefined) {
      const name = String(req.body.name).trim();
      if (name.length < 2) {
        return res.status(400).json({ success: false, message: 'Name must be at least 2 characters' });
      }
      updates.name = name;
    }
    if (req.body.phone !== undefined) {
      const phone = String(req.body.phone).trim();
      if (phone && !/^[0-9+\-\s()]{6,20}$/.test(phone)) {
        return res.status(400).json({ success: false, message: 'Phone number is not valid' });
      }
      updates.phone = phone;
    }
    if (req.body.avatar !== undefined) updates.avatar = String(req.body.avatar).trim();
    if (req.body.newsletterOptIn !== undefined) updates.newsletterOptIn = !!req.body.newsletterOptIn;

    if (!Object.keys(updates).length) {
      return res.status(400).json({ success: false, message: 'Nothing to update' });
    }

    await Buyer.updateOne({ _id: req.buyer._id }, { $set: updates });
    const buyer = await Buyer.findById(req.buyer._id);
    res.status(200).json({ success: true, message: 'Profile updated', data: publicProfile(buyer) });
  } catch (error) {
    console.error('Error updating buyer profile:', error);
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: 'That account already exists' });
    }
    res.status(500).json({ success: false, message: 'Failed to update profile' });
  }
};

/**
 * @route PUT /api/buyer/password
 */
exports.changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ success: false, message: 'Current and new password are required' });
    }
    if (String(newPassword).length < 6) {
      return res.status(400).json({ success: false, message: 'New password must be at least 6 characters' });
    }

    const buyer = await Buyer.findById(req.buyer._id).select('+password');
    if (!buyer) return res.status(404).json({ success: false, message: 'Account not found' });

    const matches = await buyer.matchPassword(currentPassword);
    if (!matches) {
      return res.status(401).json({ success: false, message: 'Current password is incorrect' });
    }

    buyer.password = String(newPassword);
    await buyer.save();

    res.status(200).json({ success: true, message: 'Password updated' });
  } catch (error) {
    console.error('Error changing password:', error);
    res.status(500).json({ success: false, message: 'Failed to change password' });
  }
};

/**
 * @route GET /api/buyer/addresses
 */
exports.listAddresses = async (req, res) => {
  try {
    const buyer = await Buyer.findById(req.buyer._id).select('addresses');
    res.status(200).json({ success: true, data: buyer.addresses });
  } catch (error) {
    console.error('Error listing addresses:', error);
    res.status(500).json({ success: false, message: 'Failed to load addresses' });
  }
};

/**
 * @route POST /api/buyer/addresses
 */
exports.createAddress = async (req, res) => {
  try {
    const address = toAddressPayload(req.body);
    const invalid = validateAddress(address);
    if (invalid) return res.status(400).json({ success: false, message: invalid });

    const buyer = await Buyer.findById(req.buyer._id).select('addresses');
    // The first address has to become the default, otherwise checkout would open
    // with nothing selected and no way to proceed.
    const shouldBeDefault =
      address.isDefaultShipping === true || buyer.addresses.length === 0;

    if (shouldBeDefault) {
      buyer.addresses.forEach((existing) => {
        existing.isDefaultShipping = false;
      });
      address.isDefaultShipping = true;
    }
    if (address.isDefaultBilling) {
      buyer.addresses.forEach((existing) => {
        existing.isDefaultBilling = false;
      });
    }

    buyer.addresses.push(address);
    await buyer.save();

    const created = buyer.addresses[buyer.addresses.length - 1];
    res.status(201).json({ success: true, message: 'Address saved', data: created });
  } catch (error) {
    console.error('Error creating address:', error);
    res.status(500).json({ success: false, message: 'Failed to save address' });
  }
};

/**
 * @route PUT /api/buyer/addresses/:addressId
 */
exports.updateAddress = async (req, res) => {
  try {
    const buyer = await Buyer.findById(req.buyer._id).select('addresses');
    const address = buyer.addresses.id(req.params.addressId);
    if (!address) {
      return res.status(404).json({ success: false, message: 'Address not found' });
    }

    const patch = toAddressPayload(req.body);
    const merged = { ...address.toObject(), ...patch };
    const invalid = validateAddress(merged);
    if (invalid) return res.status(400).json({ success: false, message: invalid });

    for (const field of ADDRESS_FIELDS) {
      if (patch[field] !== undefined) address[field] = patch[field];
    }

    if (patch.isDefaultShipping) {
      buyer.addresses.forEach((other) => {
        if (String(other._id) !== String(address._id)) other.isDefaultShipping = false;
      });
    }
    if (patch.isDefaultBilling) {
      buyer.addresses.forEach((other) => {
        if (String(other._id) !== String(address._id)) other.isDefaultBilling = false;
      });
    }

    await buyer.save();
    res.status(200).json({ success: true, message: 'Address updated', data: address });
  } catch (error) {
    console.error('Error updating address:', error);
    res.status(500).json({ success: false, message: 'Failed to update address' });
  }
};

/**
 * @route DELETE /api/buyer/addresses/:addressId
 */
exports.deleteAddress = async (req, res) => {
  try {
    const buyer = await Buyer.findById(req.buyer._id).select('addresses');
    const address = buyer.addresses.id(req.params.addressId);
    if (!address) {
      return res.status(404).json({ success: false, message: 'Address not found' });
    }
    const wasDefault = address.isDefaultShipping;
    address.deleteOne();

    // Never leave an account without a default shipping address.
    if (wasDefault && buyer.addresses.length) buyer.addresses[0].isDefaultShipping = true;

    await buyer.save();
    res.status(200).json({ success: true, message: 'Address removed', data: buyer.addresses });
  } catch (error) {
    console.error('Error deleting address:', error);
    res.status(500).json({ success: false, message: 'Failed to remove address' });
  }
};

/**
 * @route PUT /api/buyer/addresses/:addressId/default
 */
exports.setDefaultAddress = async (req, res) => {
  try {
    const buyer = await Buyer.findById(req.buyer._id).select('addresses');
    const address = buyer.addresses.id(req.params.addressId);
    if (!address) {
      return res.status(404).json({ success: false, message: 'Address not found' });
    }
    buyer.addresses.forEach((other) => {
      other.isDefaultShipping = String(other._id) === String(address._id);
    });
    await buyer.save();
    res.status(200).json({ success: true, message: 'Default address updated', data: buyer.addresses });
  } catch (error) {
    console.error('Error setting default address:', error);
    res.status(500).json({ success: false, message: 'Failed to update default address' });
  }
};

exports.publicProfile = publicProfile;
