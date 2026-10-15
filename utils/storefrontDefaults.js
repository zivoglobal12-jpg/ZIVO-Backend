/**
 * The storefront copy as it shipped. Used to fill sections the admin has not
 * edited yet, so a fresh database renders the same site as before and every
 * line can then be changed from SELL → Storefront → Storefront Content.
 */
module.exports = {
  navigation: {
    links: [
      { label: 'New arrivals', href: '/discover?sort=recent' },
      { label: 'Artists', href: '/artists' },
      { label: 'About', href: '/about' },
    ],
  },

  home: {
    assurances: [
      { title: 'Certificate of authenticity', body: 'Every original ships with its certificate number and the artist’s statement.' },
      { title: '14-day returns', body: 'Changed your mind? Start a return within fourteen days of delivery.' },
      { title: 'Delivery included', body: 'Shipping is carried by us on every order, packed for fine art.' },
      { title: 'Secure checkout', body: 'Cards, UPI and net banking through Razorpay, with encrypted transactions.' },
    ],
    collection: {
      eyebrow: 'The collection',
      title: 'Originals chosen by our curators',
      description: 'Each piece is reviewed before it hangs here.',
    },
    categories: {
      eyebrow: 'Browse',
      title: 'Shop by category',
      description: '',
    },
    statement: {
      eyebrow: 'Statement pieces',
      title: 'Work that holds the room',
      description: 'The highest-valued originals currently on sale, chosen for scale, medium and the artist’s record.',
    },
    howItWorks: {
      eyebrow: 'How it works',
      title: 'Collecting, without the guesswork',
      steps: [
        {
          title: 'Find the work',
          body: 'Filter the collection by category, medium, artist or budget. Every listing you see is on sale right now.',
          href: '/discover',
          hrefLabel: 'Browse the collection',
        },
        {
          title: 'Buy outright, or offer',
          body: 'Add to cart for instant checkout, or open an offer on a piece and negotiate with our curators.',
          href: '/artists',
          hrefLabel: 'Meet the artists',
        },
        {
          title: 'Delivered and certified',
          body: 'We pack, certify and dispatch, then track the piece to your door and stay available for returns.',
          href: '/profile/orders',
          hrefLabel: 'Track an order',
        },
      ],
    },
    artists: {
      eyebrow: 'Represented',
      title: 'The artists behind the work',
      description: 'Every listing on Kalivo comes from an artist we review and stand behind.',
    },
    justIn: {
      eyebrow: 'Just in',
      title: 'New this week',
      description: '',
    },
    closing: {
      eyebrow: 'Next step',
      title: 'The right piece is already hanging here.',
      body: 'Create an account to save work, open an offer on a piece you love, and follow an order from checkout to your wall.',
      primaryLabel: 'Browse the collection',
      primaryLink: '/discover',
      secondaryLabel: 'Create an account',
      secondaryLink: '/signup',
    },
  },

  advisor: {
    enabled: true,
    title: 'Complimentary Art Advice',
    body:
      'You already know what you love — our curators are here to help you find it faster. Tell us about your style, your space and your budget, and we will send a shortlist of originals chosen for you. Free, no obligation, no art-speak.',
    ctaLabel: 'Connect with a curator',
    ctaLink: '/contact?topic=advisory',
    imageUrl: '',
  },

  auth: {
    eyebrow: 'Kalivo Art',
    heading: 'Originals, not prints',
    body:
      'Originals only, reviewed before they are listed, priced by the artist who made them. Nothing here is a print, and nothing is duplicated for a second buyer.',
    imageUrl: '',
  },

  footer: {
    tagline:
      'Curated originals from emerging and established artists worldwide. Every piece is reviewed by our curatorial team and ships with a certificate of authenticity.',
    newsletterLabel: 'Collector list',
    copyright: 'Kalivo Art. All rights reserved.',
    columns: [
      {
        heading: 'For buyers',
        links: [
          { label: 'Art advisory', href: '/advisory' },
          { label: 'Buyer FAQ', href: '/faq' },
          { label: 'Return policy', href: '/returns' },
          { label: 'Trade program', href: '/trade' },
        ],
      },
      {
        heading: 'For artists',
        links: [
          { label: 'Why sell', href: '/sell-with-us' },
          { label: 'Artist handbook', href: '/handbook' },
        ],
      },
      {
        heading: 'About us',
        links: [
          { label: 'About Kalivo Art', href: '/about' },
          { label: 'The journal', href: '/editorial' },
          { label: 'Careers', href: '/careers' },
          { label: 'Contact us', href: '/contact' },
        ],
      },
    ],
    legalLinks: [
      { label: 'Terms of service', href: '/terms' },
      { label: 'Privacy policy', href: '/privacy' },
      { label: 'Copyright policy', href: '/copyright' },
    ],
  },

  contact: {
    topics: ['Buying a work', 'Offer or negotiation', 'Commission or advisory', 'Selling my work', 'Something else'],
    routes: [
      { href: '/faq', label: 'Buyer FAQ', detail: 'Shipping, condition reports, certificates and payment.' },
      { href: '/returns', label: 'Returns & refunds', detail: 'The 14-day window and how a return is arranged.' },
      { href: '/advisory', label: 'Art advisory', detail: 'Curated shortlists for a specific room or budget.' },
      { href: '/sell-with-us', label: 'Sell your work', detail: 'How artists are reviewed and listed.' },
    ],
  },
};
