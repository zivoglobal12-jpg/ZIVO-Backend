const { rupeesToPaise, percentOf } = require('./money');
const { WalletError, applyMovement } = require('./walletService');

/**
 * The seller's credit for one artwork: (agreed price − Kalivo commission).
 * Exactly one per artwork, whichever event comes first creates it:
 *   listing   the admin published it on the buyer storefront (Products)
 *   pickup    a courier collected it (Delivery)
 * It is then released (locked → available) by an approved unlock appeal or a
 * passed physical inspection, or reversed when the inspection fails.
 *
 * All functions run inside the caller's MongoDB transaction (`session`) and
 * update `artwork.sellerCredit`; the caller saves the artwork.
 */

function creditFor(artwork, commissionPercent) {
  const grossPaise = rupeesToPaise(artwork.price);
  if (!Number.isSafeInteger(grossPaise) || grossPaise <= 0) {
    throw new WalletError('The artwork has no valid agreed price', 409);
  }
  return grossPaise - percentOf(grossPaise, commissionPercent);
}

/** Lock the credit unless it already exists. Returns { amountPaise, created }. */
async function lockCredit(session, artwork, { via, commissionPercent, actorType = 'admin', actorId = '', remarks = '', taskId = null }) {
  if (artwork.sellerCredit?.status) return { amountPaise: artwork.sellerCredit.amountPaise || 0, created: false };
  const amountPaise = creditFor(artwork, commissionPercent);
  if (amountPaise > 0) {
    await applyMovement(session, {
      sellerId: artwork.sellerId,
      type: 'product_credit_locked',
      amountPaise,
      idempotencyKey: `artwork-credit-lock:${artwork._id}`,
      refs: { artworkId: artwork._id, taskId },
      remarks: remarks || `${artwork.title} (${commissionPercent}% commission)`,
      actorType,
      actorId,
    });
  }
  artwork.sellerCredit = {
    status: 'locked',
    amountPaise,
    commissionPercent,
    lockedVia: via,
    lockedAt: new Date(),
  };
  return { amountPaise, created: true };
}

/** locked → available. No-op when already released. Returns the amount moved (0 if nothing). */
async function releaseCredit(session, artwork, { via, actorType = 'admin', actorId = '', remarks = '', refs = {} }) {
  const credit = artwork.sellerCredit;
  if (!credit?.status || credit.status === 'released') return 0;
  if (credit.status === 'reversed') throw new WalletError('This credit was reversed and cannot be released', 409);
  if (credit.amountPaise > 0) {
    await applyMovement(session, {
      sellerId: artwork.sellerId,
      type: 'product_credit_released',
      amountPaise: credit.amountPaise,
      idempotencyKey: `artwork-credit-release:${artwork._id}`,
      refs: { artworkId: artwork._id, ...refs },
      remarks,
      actorType,
      actorId,
    });
  }
  artwork.set('sellerCredit.status', 'released');
  artwork.set('sellerCredit.releasedAt', new Date());
  artwork.set('sellerCredit.releasedVia', via);
  return credit.amountPaise || 0;
}

/**
 * Cancel a credit that is still locked. A credit already released to the
 * seller is not taken back automatically (it may have been withdrawn); the
 * caller is told so it can be handled as an adjustment.
 */
async function reverseCredit(session, artwork, { actorType = 'admin', actorId = '', remarks = '', refs = {} }) {
  const credit = artwork.sellerCredit;
  if (!credit?.status || credit.status === 'reversed') return { reversed: 0, alreadyReleased: false };
  if (credit.status === 'released') return { reversed: 0, alreadyReleased: true };
  if (credit.amountPaise > 0) {
    await applyMovement(session, {
      sellerId: artwork.sellerId,
      type: 'product_credit_reversed',
      amountPaise: credit.amountPaise,
      idempotencyKey: `artwork-credit-reverse:${artwork._id}`,
      refs: { artworkId: artwork._id, ...refs },
      remarks,
      actorType,
      actorId,
    });
  }
  artwork.set('sellerCredit.status', 'reversed');
  return { reversed: credit.amountPaise || 0, alreadyReleased: false };
}

module.exports = { creditFor, lockCredit, releaseCredit, reverseCredit };
