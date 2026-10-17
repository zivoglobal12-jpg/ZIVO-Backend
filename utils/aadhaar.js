/**
 * Aadhaar format check. Aadhaar numbers are 12 digits, never start with 0 or 1,
 * and end in a Verhoeff check digit, so a typo in any single digit or a swap of
 * two neighbouring digits is caught here. This validates the number's shape; it
 * does not confirm it with UIDAI.
 */

const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

function normaliseAadhaar(value) {
  return String(value || '').replace(/\D/g, '');
}

function isValidAadhaar(value) {
  const digits = normaliseAadhaar(value);
  if (!/^[2-9]\d{11}$/.test(digits)) return false;
  let c = 0;
  digits
    .split('')
    .reverse()
    .forEach((digit, i) => {
      c = D[c][P[i % 8][Number(digit)]];
    });
  return c === 0;
}

function maskAadhaar(value) {
  const digits = normaliseAadhaar(value);
  return digits.length === 12 ? `XXXX XXXX ${digits.slice(8)}` : '';
}

/** What the seller app needs to know about identity verification. */
function kycSummary(seller) {
  const idProof = seller?.documents?.idProof || {};
  const onFile = isValidAadhaar(idProof.aadhaarNumber);
  const rejected = idProof.status === 'rejected';
  return {
    aadhaarOnFile: onFile,
    aadhaarMasked: onFile ? maskAadhaar(idProof.aadhaarNumber) : '',
    aadhaarVerified: onFile && idProof.verifiedVia === 'aadhaar_otp',
    nameOnAadhaar: idProof.verifiedVia === 'aadhaar_otp' ? idProof.nameOnRecord || '' : '',
    idStatus: onFile ? idProof.status || 'pending' : 'missing',
    canUpload: onFile && !rejected,
    message: !onFile
      ? 'Verify your Aadhaar first — then you can upload artworks.'
      : rejected
        ? 'Your Aadhaar was rejected by our team. Update it to upload artworks again.'
        : '',
  };
}

module.exports = { isValidAadhaar, maskAadhaar, normaliseAadhaar, kycSummary };
