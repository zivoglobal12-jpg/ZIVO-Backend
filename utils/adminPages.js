/**
 * Every admin-panel page an employee can be given, in sidebar order.
 *
 *   id     the page (also the admin panel's tab id)
 *   tabs   every screen that belongs to it (list + its detail screens)
 *   api    the API areas the page needs; an employee may call only these
 *
 * The main admin assigns pages to an employee; `protect` then lets that
 * employee reach only the APIs of those pages, so hiding a menu item is never
 * the only protection. Owner-only pages (Create Employee, Buyer Admins) are
 * not in this list and cannot be assigned.
 *
 * Pages with no API (the older demo screens) are listed too, so the admin can
 * still show or hide them.
 */
const PAGES = [
  // Main
  { id: 'dashboard', label: 'Dashboard', group: 'Main', tabs: ['dashboard'], api: ['/api/admin/artworks', '/api/admin/sellers', '/api/reviewer-auth/all'] },
  { id: 'operations', label: 'Operations', group: 'Main', tabs: ['operations'], api: [] },
  { id: 'products', label: 'Products', group: 'Main', tabs: ['products'], api: ['/api/admin/products'] },

  // Seller
  { id: 'sellers', label: 'Sellers', group: 'Seller', tabs: ['sellers', 'seller-details'], api: ['/api/admin/sellers', '/api/sellers', '/api/admin/artworks'] },
  { id: 'seller-verification', label: 'Verification (KYC)', group: 'Seller', tabs: ['seller-verification'], api: ['/api/sellers', '/api/admin/sellers'] },
  { id: 'reviewers', label: 'Reviewers', group: 'Reviewer', tabs: ['reviewers', 'reviewer-details', 'assign-reviewer'], api: ['/api/reviewer-auth/all', '/api/admin/reviewers', '/api/admin/assignments-history', '/api/admin/artworks'] },
  { id: 'reviewer-appeals', label: 'Reviewer Appeals', group: 'Reviewer', tabs: ['reviewer-appeals'], api: ['/api/reviewer-auth/all', '/api/admin/reviewers'] },

  { id: 'seller-exhibitions', label: 'Exhibitions', group: 'Seller', tabs: ['seller-exhibitions'], api: ['/api/admin/seller-ops'] },
  { id: 'delivery-management', label: 'Delivery (Pickups)', group: 'Seller', tabs: ['delivery-management'], api: ['/api/admin/delivery'] },
  { id: 'product-verification', label: 'Product Verification', group: 'Seller', tabs: ['product-verification'], api: ['/api/admin/product-verification'] },
  { id: 'withdrawal-requests', label: 'Withdrawal Requests', group: 'Seller', tabs: ['withdrawal-requests'], api: ['/api/admin/withdrawals'] },

  // Where sellers and reviewers meet
  { id: 'artwork-gallery', label: 'Artwork Gallery', group: 'SellerReviewerConnect', tabs: ['artwork-gallery', 'artwork-details', 'artwork-review'], api: ['/api/admin/artworks', '/api/admin/assignments-history', '/api/reviewer-auth/all', '/api/metadata'] },
  { id: 'artwork-table', label: 'Artwork Table', group: 'SellerReviewerConnect', tabs: ['artwork-table', 'artwork-details'], api: ['/api/admin/artworks', '/api/admin/assignments-history', '/api/reviewer-auth/all', '/api/metadata'] },
  { id: 'reviews-dashboard', label: 'Reviews', group: 'SellerReviewerConnect', tabs: ['reviews-dashboard', 'review-details'], api: ['/api/admin/artworks', '/api/reviewer-auth/all'] },

  { id: 'pricing-dashboard', label: 'Pricing Engine', group: 'SellerReviewerConnect', tabs: ['pricing-dashboard', 'artwork-price-eval'], api: ['/api/admin/artworks'] },
  { id: 'offers', label: 'Artwork Offers', group: 'SellerReviewerConnect', tabs: ['offers', 'create-offer', 'offer-details'], api: ['/api/admin/artworks'] },
  { id: 'negotiation-center', label: 'Negotiations', group: 'SellerReviewerConnect', tabs: ['negotiation-center'], api: ['/api/admin/artworks'] },

  // Buyer
  { id: 'buyer-dashboard', label: 'Buyer Dashboard', group: 'Buyer', tabs: ['buyer-dashboard'], api: ['/api/admin/buyer/dashboard'] },
  { id: 'buyers', label: 'Buyer Accounts', group: 'Buyer', tabs: ['buyers', 'buyer-details'], api: ['/api/admin/buyer/buyers'] },
  { id: 'buyer-orders', label: 'Buyer Orders', group: 'Buyer', tabs: ['buyer-orders', 'buyer-order-details'], api: ['/api/admin/buyer/orders'] },
  { id: 'buyer-returns', label: 'Returns & Cancels', group: 'Buyer', tabs: ['buyer-returns', 'buyer-order-details'], api: ['/api/admin/buyer/orders'] },
  { id: 'buyer-payments', label: 'Payment Ledger', group: 'Buyer', tabs: ['buyer-payments'], api: ['/api/admin/buyer/payments'] },
  { id: 'buyer-holds', label: 'Holds & Sold', group: 'Buyer', tabs: ['buyer-holds'], api: ['/api/admin/buyer/artworks'] },
  { id: 'buyer-offer-queue', label: 'Offer Queue', group: 'Buyer', tabs: ['buyer-offer-queue'], api: ['/api/admin/buyer/offers'] },
  { id: 'buyer-enquiries', label: 'Buyer Enquiries', group: 'Buyer', tabs: ['buyer-enquiries'], api: ['/api/site/admin/contacts'] },

  // Storefront
  { id: 'storefront-content', label: 'Storefront Content', group: 'Storefront', tabs: ['storefront-content'], api: ['/api/admin/buyer/content', '/api/admin/buyer/uploads'] },
  { id: 'buyer-offers', label: 'Home Banners', group: 'Storefront', tabs: ['buyer-offers'], api: ['/api/buyer-offers', '/api/admin/buyer/uploads'] },
  { id: 'buyer-coupons', label: 'Coupons', group: 'Storefront', tabs: ['buyer-coupons'], api: ['/api/admin/buyer/coupons'] },
  { id: 'site-pages', label: 'Site Pages & FAQ', group: 'Storefront', tabs: ['site-pages'], api: ['/api/site/admin/pages'] },
  { id: 'site-articles', label: 'Journal', group: 'Storefront', tabs: ['site-articles'], api: ['/api/site/admin/articles', '/api/admin/buyer/uploads'] },
  { id: 'buyer-newsletter', label: 'Newsletter', group: 'Storefront', tabs: ['buyer-newsletter'], api: ['/api/site/admin/newsletter'] },
  { id: 'store-settings', label: 'Store Settings', group: 'Storefront', tabs: ['store-settings'], api: ['/api/admin/buyer/settings'] },

  // Older screens (demo data, no backend yet)
  { id: 'purchases', label: 'Purchases', group: 'Acquisitions & Payments', tabs: ['purchases', 'purchase-details', 'purchase-approval'], api: [] },
  { id: 'payments-dashboard', label: 'Payments', group: 'Acquisitions & Payments', tabs: ['payments-dashboard'], api: [] },
  { id: 'pickup-management', label: 'Logistics Pickups', group: 'Logistics & Vaults', tabs: ['pickup-management', 'pickup-details'], api: [] },
  { id: 'warehouse-dashboard', label: 'Warehouses', group: 'Logistics & Vaults', tabs: ['warehouse-dashboard', 'warehouse-list', 'warehouse-details'], api: [] },
  { id: 'inventory', label: 'Inventory (SKUs)', group: 'Logistics & Vaults', tabs: ['inventory', 'inventory-details'], api: [] },
  { id: 'analytics', label: 'Analytics', group: 'Analytics & Reports', tabs: ['analytics', 'seller-analytics', 'reviewer-analytics'], api: [] },
  { id: 'reports', label: 'Tax & Escrow Reports', group: 'Analytics & Reports', tabs: ['reports'], api: ['/api/tax-documents/admin'] },
  { id: 'support-tickets', label: 'Support Desk', group: 'Support & Staff', tabs: ['support-tickets', 'ticket-details'], api: [] },

  // System
  { id: 'notifications', label: 'Notifications', group: 'System & Admin', tabs: ['notifications', 'create-notification'], api: [] },
  { id: 'app-content', label: 'App Content & FAQs', group: 'System & Admin', tabs: ['app-content'], api: [] },
  { id: 'metadata-settings', label: 'System Metadata', group: 'System & Admin', tabs: ['metadata-settings'], api: ['/api/metadata'] },
];

const BY_ID = new Map(PAGES.map((p) => [p.id, p]));

/** API areas every employee needs: their own profile, password and logout. */
const COMMON_API = ['/api/auth/profile', '/api/auth/change-password', '/api/auth/logout'];
/** Screens every employee has. */
const COMMON_TABS = ['profile'];

function validPermissions(list) {
  return [...new Set((Array.isArray(list) ? list : []).map(String))].filter((id) => BY_ID.has(id));
}

function apiAreasFor(permissions) {
  const areas = new Set(COMMON_API);
  for (const id of validPermissions(permissions)) for (const a of BY_ID.get(id).api) areas.add(a);
  return [...areas];
}

function tabsFor(permissions) {
  const tabs = new Set(COMMON_TABS);
  for (const id of validPermissions(permissions)) for (const t of BY_ID.get(id).tabs) tabs.add(t);
  return [...tabs];
}

/** The catalog without API details, for the Create Employee checklist. */
function publicCatalog() {
  return PAGES.map(({ id, label, group, api }) => ({ id, label, group, live: api.length > 0 }));
}

module.exports = { PAGES, validPermissions, apiAreasFor, tabsFor, publicCatalog };
