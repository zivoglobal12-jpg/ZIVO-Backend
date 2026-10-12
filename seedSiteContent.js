/**
 * Seeds the buyer-facing site content: the pages behind the footer links, the
 * Kalivo Journal articles, and nothing else. Reruns are safe — an existing page
 * or article is left alone unless --force is passed, so edits made in the SELL
 * admin panel are never rolled back by accident.
 *
 *   node seedSiteContent.js
 *   node seedSiteContent.js --force
 */
require('dotenv').config();
const mongoose = require('mongoose');
const SitePage = require('./models/SitePage');
const Article = require('./models/Article');

const force = process.argv.includes('--force');

const PAGES = [
  {
    slug: 'about',
    title: 'About Kalivo',
    subtitle: 'A curated marketplace for original art',
    intro:
      'Kalivo lists original work from independent artists. Every piece on the site is reviewed before it goes live, priced by the artist, and sold directly to collectors — one original, one owner, no prints and no multiples.',
    metaDescription: 'How Kalivo selects, reviews and sells original artwork from independent artists.',
    blocks: [
      {
        type: 'heading',
        heading: 'What we list',
        body: 'Only originals. Each listing carries the artist’s title, medium, dimensions, year, condition notes and, where the artist supplies it, a certificate number and provenance record.',
      },
      {
        type: 'heading',
        heading: 'How a piece gets on the site',
        items: [
          { label: 'The artist submits', detail: 'Photographs, measurements, medium, year, condition and asking price are uploaded with provenance and any certificate documents.' },
          { label: 'A curator reviews it', detail: 'Every submission is assigned to a reviewer who checks the work against the listing claims and records a verdict. Nothing appears in the catalogue before that verdict.' },
          { label: 'The listing goes live', detail: 'Approved work is published at the artist’s price. Collectors can buy it outright or open a negotiation thread with an offer.' },
        ],
      },
      {
        type: 'heading',
        heading: 'What the collector gets',
        items: [
          { label: 'One original', detail: 'Once a piece is bought it is marked sold and leaves the open catalogue. Reserved pieces show the hold window on the listing.' },
          { label: 'A tracked shipment', detail: 'Dispatched in padded, insured packaging with a courier tracking number added to your order as soon as it leaves us.' },
          { label: 'An invoice you can keep', detail: 'Every confirmed order carries a downloadable invoice with the piece, price, taxes and shipping shown separately.' },
        ],
      },
      {
        type: 'heading',
        heading: 'Money and currency',
        body: 'Catalogue prices are quoted in US dollars. Payment is collected in Indian rupees through Razorpay at the published conversion rate, so the amount on your bank statement is the rupee equivalent of the total shown at checkout.',
      },
    ],
  },
  {
    slug: 'faq',
    title: 'Buyer FAQ',
    subtitle: 'Answers to the questions we get most often',
    intro: 'Buying an original online raises practical questions. These answers describe how Kalivo actually works, not how we wish shopping worked.',
    metaDescription: 'Frequently asked questions about buying, offers, payment, shipping and returns on Kalivo.',
    blocks: [
      {
        type: 'faq',
        heading: 'Buying and reserving',
        items: [
          { label: 'Is everything on Kalivo an original?', detail: 'Yes. Listings are single original works submitted by the artist. Once a piece is purchased it is marked sold and can no longer be added to another cart.' },
          { label: 'Can I make an offer instead of paying the asking price?', detail: 'Where a listing is open to negotiation, submit your offer from the artwork page. A curator answers within 48 hours with an acceptance, a counter figure, or a decline. You can withdraw an open offer at any time.' },
          { label: 'What happens when my offer is accepted?', detail: 'The piece is reserved for you and you have 24 hours to complete payment at the agreed figure. If the window closes without payment the reservation is released and the work returns to the catalogue.' },
          { label: 'Can two people buy the same piece?', detail: 'Checkout claims the artwork atomically. If it is already reserved or sold, the order is rejected rather than created — you will see the reason on screen.' },
        ],
      },
      {
        type: 'faq',
        heading: 'Payment and invoices',
        items: [
          { label: 'How do I pay?', detail: 'Checkout opens Razorpay — UPI, cards, net banking and wallets. Prices are shown in US dollars and the charge settles in Indian rupees at the published conversion rate.' },
          { label: 'When is my card charged?', detail: 'Only when the gateway confirms the payment. An order that is created but left unpaid sits in “pending payment” and cancels itself when its window expires.' },
          { label: 'Do I get an invoice?', detail: 'Yes. From Orders in your account, once payment has confirmed. The invoice lists the artwork, the agreed price, taxes and shipping separately.' },
          { label: 'My payment failed but the order exists — what now?', detail: 'Open the order and pay again; the amount is recalculated from the same line items. Nothing is charged for a failed attempt, and Razorpay does not debit a payment it did not capture.' },
        ],
      },
      {
        type: 'faq',
        heading: 'Shipping, delivery and returns',
        items: [
          { label: 'How is artwork packed?', detail: 'Acid-free interleaving, corner protection and a rigid outer box. Fragile and large-format work is crated. Shipping is quoted at checkout before you pay.' },
          { label: 'How long does delivery take?', detail: 'Dispatch normally happens within two working days of confirmation. Once shipped, the courier tracking number appears on your order and the status moves to “shipped”. Domestic deliveries normally land within a week of dispatch.' },
          { label: 'What if the piece arrives damaged?', detail: 'Photograph the packaging and the work on the day it arrives, then request a return from the order page and describe what is wrong. Damage claims are the clearest case for a full refund, and we raise them with the carrier.' },
          { label: 'Can I change my mind?', detail: 'Return requests can be raised while an order is shipped or delivered, from the order page in your account. Read the Returns page for the windows and the conditions that apply.' },
        ],
      },
      {
        type: 'faq',
        heading: 'Your account',
        items: [
          { label: 'How do I change my password or address?', detail: 'Account → Settings and Account → Addresses. Saved addresses are only ever used to quote shipping and print the delivery label.' },
          { label: 'How do I see my offers and orders together?', detail: 'Account → My offers lists every negotiation thread and its state; Account → Orders lists every purchase and its shipment status.' },
          { label: 'Can I delete my account?', detail: 'Write to us through the contact page and ask. We remove personal data once any open order, refund or dispute on the account is closed.' },
        ],
      },
    ],
  },
  {
    slug: 'returns',
    title: 'Returns & Refunds',
    subtitle: 'What you can send back, when, and how the money comes back',
    intro:
      'Original artwork is not a commodity return, so the rules below are specific. They describe what the order system actually allows you to do today.',
    metaDescription: 'Kalivo return windows, damage claims, refund processing and restocking conditions.',
    blocks: [
      {
        type: 'heading',
        heading: 'When a return can be raised',
        items: [
          { label: 'Damaged or not as described', detail: 'Raise it as soon as the parcel arrives. Photograph the outer box, the inner wrapping and the work before you move anything. This is the case for a full refund including shipping.' },
          { label: 'Changed your mind', detail: 'A return request can be raised from the order page while the order is in transit or after delivery. Tell us why; the curator handling the order replies with the agreed next step.' },
          { label: 'After an order is completed', detail: 'You can still raise a return request from a completed order. Requests on old orders are reviewed case by case rather than refused automatically.' },
        ],
      },
      {
        type: 'heading',
        heading: 'Conditions we have to hold you to',
        items: [
          { label: 'The work must come back as it went out', detail: 'Original packaging where you still have it, no mounting, framing, stretching, hanging or cleaning, and no alteration of the surface or the certificate documents.' },
          { label: 'One-of-a-kind means no exchange', detail: 'A returned piece goes back into the catalogue rather than being swapped for another work. Your refund is the money, not a substitute.' },
          { label: 'Collect-on-delivery pieces', detail: 'Where a work was installed or collected in person, the return is arranged through the same channel and inspected before any refund is issued.' },
        ],
      },
      {
        type: 'heading',
        heading: 'How refunds are processed',
        items: [
          { label: 'Full refund', detail: 'The entire settled amount, including shipping, is reversed to the original payment method through the gateway. Nothing is paid out to a different card or account.' },
          { label: 'Partial refund', detail: 'Used when part of an order is conceded — for example shipping retained when the work itself was fine. The refunded figure is shown on the order as “partially refunded”.' },
          { label: 'Timing', detail: 'We issue the refund the day a return is approved. Banks and card networks typically take 5–7 working days to show it; UPI and wallet refunds are usually faster.' },
          { label: 'Currency', detail: 'The refund goes back in the currency you were charged — Indian rupees — at the same settlement value the charge was made at.' },
        ],
      },
      {
        type: 'heading',
        heading: 'How to start one',
        body: 'Open the order in your account and use “Request return”, or write to us through the contact page quoting your order number. A request raised with photographs of the packaging and the work is resolved far faster than one raised without.',
      },
    ],
  },
  {
    slug: 'terms',
    title: 'Terms of Service',
    subtitle: 'The agreement between you, Kalivo, and the artist',
    intro:
      'These terms cover buying through the Kalivo storefront. They are written to match the behaviour of the site rather than to sound impressive — where the platform does something, it is described here.',
    metaDescription: 'Kalivo terms of service for collectors: listings, offers, payment, title, risk and liability.',
    blocks: [
      {
        type: 'heading',
        heading: '1. The listing is the offer',
        items: [
          { label: 'Artist-supplied information', detail: 'Title, medium, dimensions, year, condition, provenance and price are supplied by the artist and checked by a Kalivo curator before publication. We describe what we verified; we do not upgrade it.' },
          { label: 'Authentication, not appraisal', detail: 'A curator verdict confirms that the work matches its listing and is an original by the stated artist at the time of review. It is not a valuation for insurance or resale, and no third-party certificate of market value is implied.' },
          { label: 'Colour and scale', detail: 'Photographs are of the actual work. Screen calibration and lighting differ; dimensions in the listing govern, not the crop of a photograph.' },
        ],
      },
      {
        type: 'heading',
        heading: '2. Offers and negotiation',
        items: [
          { label: 'An offer is not a purchase', detail: 'Submitting an offer creates a thread, not an order. Only an acceptance followed by completed payment forms a sale.' },
          { label: 'Windows are real', detail: 'Threads close after 48 hours without a curator response, and an accepted figure reserves the work for 24 hours. After that the reservation lapses and the listing returns to the catalogue.' },
          { label: 'Withdrawal', detail: 'You may withdraw an open offer at any time before it is answered. Once it has been accepted, the acceptance and its payment window stand.' },
        ],
      },
      {
        type: 'heading',
        heading: '3. Price, payment and taxes',
        items: [
          { label: 'Display currency', detail: 'Catalogue prices are quoted in US dollars. Payment is collected in Indian rupees through Razorpay at the published conversion rate shown at checkout.' },
          { label: 'What you pay', detail: 'The artwork price, plus shipping where applicable, plus any tax line shown at checkout. Nothing is added after payment; an invoice cannot be raised against an unpaid or cancelled order.' },
          { label: 'Cancellation', detail: 'An unpaid order cancels when its payment window expires. Once a payment has been captured, cancellation is not available — a refund has to be issued through the returns process instead.' },
        ],
      },
      {
        type: 'heading',
        heading: '4. Title and risk',
        items: [
          { label: 'Ownership', detail: 'Title to the physical work passes to you when payment is captured and the piece is dispatched. Copyright stays with the artist.' },
          { label: 'Risk in transit', detail: 'Risk of loss or damage in transit sits with the shipment until delivery is recorded against your order — which is why damage on arrival is handled under the returns policy rather than absorbed by you.' },
        ],
      },
      {
        type: 'heading',
        heading: '5. Your obligations',
        items: [
          { label: 'Accurate account details', detail: 'Use your own details and a deliverable address. Orders are cancelled when contact or delivery information proves unusable.' },
          { label: 'No interference', detail: 'Do not attempt to circumvent reservation, payment or authentication checks. Accounts used for that are blocked.' },
        ],
      },
      {
        type: 'heading',
        heading: '6. Limits',
        body: 'Kalivo is the marketplace between you and the artist. Our responsibility for a listing is limited to the accuracy of the review we carried out and the handling of the order. We are not liable for subjective disappointment with a work that matches its listing, and our aggregate liability for an order is capped at the amount you paid for it.',
      },
      {
        type: 'heading',
        heading: '7. Changes',
        body: 'If we change these terms, the version on this page changes and the page keeps its update date. Orders already placed are handled under the terms that were published when the order was created.',
      },
    ],
  },
  {
    slug: 'privacy',
    title: 'Privacy Policy',
    subtitle: 'What we hold about you, why, and who can see it',
    intro:
      'This describes the data the Kalivo storefront actually stores. If a field is not collected, it is not listed here.',
    metaDescription: 'Kalivo privacy policy: account data, order data, payment handling, retention and your choices.',
    blocks: [
      {
        type: 'heading',
        heading: 'What we collect',
        items: [
          { label: 'Account', detail: 'Name, email address, phone number, your password as a salted hash, and the notification preferences you set on your account.' },
          { label: 'Delivery', detail: 'The addresses you save, and the address attached to each order. It is used to quote shipping, print the label and complete the invoice.' },
          { label: 'Orders', detail: 'Line items, amounts, the payment identifiers returned by the gateway, courier name and tracking number, delivery timestamps, and every status change with its note.' },
          { label: 'Negotiations', detail: 'The offers and counter-offers you send on a listing, and the curator replies to them.' },
          { label: 'Newsletter', detail: 'Only the email address you submit, plus the date and the page it came from.' },
        ],
      },
      {
        type: 'heading',
        heading: 'What we do not do',
        items: [
          { label: 'No card details', detail: 'Payment is handled by Razorpay. Card numbers, UPI PINs and net-banking credentials never reach a Kalivo server, so we cannot store or leak them.' },
          { label: 'No sale of your data', detail: 'Your email, phone and address are not sold, rented or handed to advertisers.' },
          { label: 'No silent profiling', detail: 'We do not build an advertising profile from your browsing of the catalogue.' },
        ],
      },
      {
        type: 'heading',
        heading: 'Who can see it',
        items: [
          { label: 'Kalivo staff', detail: 'Curators and operations staff see the buyer account behind an order they have to handle — the artwork, the shipping address and your contact details — and nothing beyond what the order needs.' },
          { label: 'The artist', detail: 'The artist who made the work is told that the piece sold. Your name, address and contact details are not passed to the artist unless a delivery step requires it.' },
          { label: 'The courier', detail: 'Only the name, address, phone number and parcel details needed to deliver.' },
          { label: 'The payment gateway', detail: 'Razorpay processes the charge and returns transaction identifiers to us.' },
        ],
      },
      {
        type: 'heading',
        heading: 'How long we keep it',
        body: 'Order and invoice records are kept while your account exists and afterwards for as long as Indian accounting and tax law requires a transaction record to be retained. Saved addresses are kept until you delete them. Newsletters are deleted when you ask to be removed.',
      },
      {
        type: 'heading',
        heading: 'Your choices',
        items: [
          { label: 'Correct it', detail: 'Edit your account, addresses and phone from your profile at any time.' },
          { label: 'Stop hearing from us', detail: 'Every promotional email carries an unsubscribe route, and the contact page will take a removal request.' },
          { label: 'Delete it', detail: 'Ask us through the contact page. Personal data is erased once any open order, refund or dispute on the account is closed, because those records have their own retention duty.' },
        ],
      },
      {
        type: 'heading',
        heading: 'Security',
        body: 'Passwords are hashed, sessions are carried in signed tokens, and buyer accounts are separated from staff accounts. No system is unbreakable; if you believe your account is compromised, change your password from Settings and tell us through the contact page.',
      },
    ],
  },
  {
    slug: 'copyright',
    title: 'Copyright Policy',
    subtitle: 'The artist keeps the copyright; you keep the object',
    intro:
      'Buying an original transfers the physical work, not the rights in the image of it. This page sets out exactly what a buyer may and may not do with a listing image.',
    metaDescription: 'Kalivo copyright policy for artists and collectors, takedown requests and permitted use.',
    blocks: [
      {
        type: 'heading',
        heading: 'Who holds what',
        items: [
          { label: 'The artist', detail: 'Copyright in the artwork and in its reproduction images stays with the artist. Listing them on Kalivo does not transfer that copyright to us or to a buyer.' },
          { label: 'The buyer', detail: 'Ownership of the physical piece, the right to resell that physical piece, and the right to display it, photograph it in your own space and share your own photograph of it.' },
          { label: 'Kalivo', detail: 'A limited licence to reproduce the artist’s images in order to market the listing while it is on the site and to keep the order record.' },
        ],
      },
      {
        type: 'heading',
        heading: 'Not allowed',
        items: [
          { label: 'Reproducing the work', detail: 'Printing, licensing, merchandising, AI-training on, or making copies or derivatives of the artwork from a listing image.' },
          { label: 'Reposting the listing', detail: 'Using the catalogue imagery as your own, including in another shop, an auction catalogue or a portfolio.' },
          { label: 'Implying authorship', detail: 'Presenting a purchased work as your own creation, or removing a certificate number and provenance record from the work’s history.' },
        ],
      },
      {
        type: 'heading',
        heading: 'Reporting infringement',
        body: 'If you are the artist, the estate, or a rights holder and a listing on Kalivo reproduces work you hold rights to, use the contact page and mark it “Copyright”. Include the listing link, how you hold the rights, and the evidence. We take down the listing while the claim is checked rather than waiting for it to be settled.',
      },
      {
        type: 'heading',
        heading: 'Repeat claims',
        body: 'Accounts that publish work they do not hold rights to, or that re-upload a listing after it has been taken down, are blocked from the platform.',
      },
    ],
  },
  {
    slug: 'advisory',
    title: 'Art Advisory',
    subtitle: 'Curatorial help for collectors building a collection',
    intro:
      'Advisory is a conversation, not a checkout step. A curator shortlists work against your brief, budget and the room it has to live in — and the piece is still bought through the ordinary listing.',
    metaDescription: 'Kalivo art advisory: shortlisting, budget planning, collection building and acquisitions support.',
    blocks: [
      {
        type: 'heading',
        heading: 'What an advisor does for you',
        items: [
          { label: 'Shortlisting', detail: 'A selection of originals against a written brief — medium, scale, palette, subject, the wall or the room, and the ceiling on spend.' },
          { label: 'Price context', detail: 'Where a figure sits against comparable work by the same artist and in the same category, and what is negotiable before you commit.' },
          { label: 'Series and collection planning', detail: 'Buying deliberately across several pieces rather than one at a time, so a collection reads as a set rather than a scatter.' },
          { label: 'Commission introductions', detail: 'Where nothing listed fits the brief, we put you in touch with an artist for a commission and carry the thread through to delivery.' },
        ],
      },
      {
        type: 'heading',
        heading: 'What it costs',
        body: 'Advisory on the Kalivo catalogue is carried by the sale; you pay the listing price or the agreed counter figure and nothing on top for the introduction. Commission projects and work outside the catalogue are quoted as a separate scope before anything starts.',
      },
      {
        type: 'heading',
        heading: 'How to start',
        body: 'Use the contact page and choose “Art advisory”. Tell us the room or the purpose, the scale you have in mind, your budget range, and when you want it hung. A curator replies with a shortlist of live listings, each with its current price and whether it is open to an offer.',
      },
      {
        type: 'heading',
        heading: 'Honest limits',
        body: 'We advise on work we can review and place. We do not value pieces for insurance or estate purposes, and we do not represent artists in the secondary market.',
      },
    ],
  },
  {
    slug: 'trade',
    title: 'Trade Program',
    subtitle: 'For interior designers, architects, galleries and hospitality buyers',
    intro:
      'Trade accounts buy the same originals as any collector, with the paperwork a project needs: specifications, site-by-site delivery, lead times and consolidated invoicing.',
    metaDescription: 'Kalivo trade programme for design professionals: specifications, project logistics and invoicing.',
    blocks: [
      {
        type: 'heading',
        heading: 'Who it is for',
        items: [
          { label: 'Interior designers and architects', detail: 'Work specified into a project, with dimensions, weights and framing details supplied for drawings and schedules.' },
          { label: 'Hotels, offices and restaurants', detail: 'Multiple pieces on one programme, delivered against a project rather than a single address.' },
          { label: 'Galleries and dealers', detail: 'Acquiring from the catalogue for onward display, subject to the same copyright terms as any buyer.' },
        ],
      },
      {
        type: 'heading',
        heading: 'What changes on a trade order',
        items: [
          { label: 'Specifications', detail: 'Full dimensions, medium, condition, framing state and installation notes per piece, in a form that drops into a schedule.' },
          { label: 'Phased logistics', detail: 'Delivery windows tied to a site programme, held dispatch until a site is ready, and separate courier references per destination.' },
          { label: 'Consolidated paperwork', detail: 'Invoicing against the project rather than one invoice per artwork where the account is set up that way.' },
          { label: 'Lead time visibility', detail: 'Where an artist can produce a companion piece, the realistic build time is stated before you commit it to a project schedule.' },
        ],
      },
      {
        type: 'heading',
        heading: 'What does not change',
        body: 'Prices are quoted in US dollars and settled in Indian rupees through the same gateway; originals remain originals, so a piece sold to one project is not available to another; and copyright stays with the artist in every case.',
      },
      {
        type: 'heading',
        heading: 'Joining',
        body: 'Apply through the contact page with the topic “Trade program”, your studio or firm name, the delivery city, and roughly what you expect to buy in the year. An account is opened manually once we have confirmed who you are.',
      },
    ],
  },
  {
    slug: 'handbook',
    title: 'Artist Handbook',
    subtitle: 'Everything the submission form asks for, and why',
    intro:
      'A listing is reviewed before it goes live. This handbook explains what each field means and what gets a submission rejected, so a first listing goes through on the first attempt.',
    metaDescription: 'Kalivo artist handbook: listing fields, photography, pricing, review outcomes and payment.',
    blocks: [
      {
        type: 'heading',
        heading: 'Before you upload',
        items: [
          { label: 'Originals only', detail: 'One work, one listing. Prints, multiples, reproductions and copies of another artist’s work are not accepted.' },
          { label: 'Photograph the actual piece', detail: 'Square-on, evenly lit, whole work in frame, no crops, no filters and no other artwork behind it. Add a scale reference and a detail shot of the surface where you can.' },
          { label: 'Know your numbers', detail: 'Dimensions with the frame if it travels with the work, medium, supporting surface, year of completion, and the condition as it is today.' },
        ],
      },
      {
        type: 'heading',
        heading: 'The fields, in order',
        items: [
          { label: 'Title, artist name, year', detail: 'The name a collector will search for. If you show work under a studio or house name, use that name here so it matches your certificates.' },
          { label: 'Category and medium', detail: 'These drive the catalogue filters. A painting listed under “Sculpture” will not be found by anyone browsing paintings.' },
          { label: 'Dimensions', detail: 'Height and width with units, depth where the piece stands off the wall, and weight if the piece is heavy enough to need a specialist hanger.' },
          { label: 'Condition', detail: 'Honest current state: hairline craquelure, a softened corner, a repaired stretcher bar. Condition is inspected at review; anything the review finds that you did not state comes back to you.' },
          { label: 'Provenance', detail: 'Where the work has been — studio collection, previous owner, exhibitions, collection number. A line of dates and names is enough; keep it factual.' },
          { label: 'Certificate number', detail: 'If you issue your own certificate, the number that ties the work to it goes here so the collector can match the document to the piece.' },
          { label: 'Price and reserve', detail: 'Your asking price, and the lowest figure you would actually release the work for. Negotiation cannot go below the reserve, whatever a collector offers.' },
          { label: 'Video', detail: 'A short pan across the surface is the strongest thing you can add. It shows brushwork, texture and true colour in a way a still cannot.' },
        ],
      },
      {
        type: 'heading',
        heading: 'What review looks at',
        items: [
          { label: 'Is it the work in the photographs?', detail: 'Surface, edges, scale and medium checked against what you stated.' },
          { label: 'Is the description defensible?', detail: 'Claims about materials, dating and authorship must match what a reviewer can see or what documents support.' },
          { label: 'Is it presentable?', detail: 'Damage, unfinished edges or a poor frame can hold a listing back even when the work itself is fine.' },
        ],
      },
      {
        type: 'heading',
        heading: 'Outcomes',
        items: [
          { label: 'Approved', detail: 'The listing goes live at your price, in the catalogue, immediately.' },
          { label: 'Returned with notes', detail: 'The reviewer says precisely what has to change — a re-shoot, a corrected dimension, a stated defect. Fix it and resubmit; there is no penalty for a second attempt.' },
          { label: 'Rejected', detail: 'Reserved for work we cannot list: not an original, not the artist’s own work, unverifiable authorship, or imagery that cannot be judged. The reason is recorded on the submission.' },
        ],
      },
      {
        type: 'heading',
        heading: 'Money',
        items: [
          { label: 'When the piece sells', detail: 'The listing is marked sold, the buyer pays through the gateway, and the settlement reaches you after the order is confirmed and dispatched.' },
          { label: 'Negotiated sales', detail: 'An accepted counter figure is the sale price. The reserve is the floor, so nothing sells below the figure you set.' },
          { label: 'Returns', detail: 'If a buyer returns a piece, the listing returns to the catalogue and the settlement is reversed. A refund on an approved return is handled the same way.' },
        ],
      },
    ],
  },
  {
    slug: 'sell-with-us',
    title: 'Sell Your Work on Kalivo',
    subtitle: 'One original, reviewed properly, sold to a real collector',
    intro:
      'Kalivo is not a print shop or an auction house. We list original work from independent artists, have each piece reviewed before it goes live, and sell it to a collector in one transaction.',
    metaDescription: 'Sell original artwork on Kalivo: how artists list, get reviewed, price and get paid.',
    blocks: [
      {
        type: 'heading',
        heading: 'How it works',
        items: [
          { label: 'Submit the work', detail: 'Photographs, dimensions, medium, condition, provenance, your asking price and your reserve. The Artist Handbook explains every field.' },
          { label: 'It gets reviewed', detail: 'A curator checks the piece against the listing before anything is published. Approved work goes live; returned work comes back to you with the exact change needed.' },
          { label: 'You keep control of price', detail: 'Your asking price is the listing price. Your reserve is the floor for negotiation, and no offer below it becomes a sale.' },
          { label: 'The collector pays', detail: 'Payment is captured through the gateway, the work is packed and dispatched with a tracking number, and your settlement follows the confirmed sale.' },
        ],
      },
      {
        type: 'heading',
        heading: 'What we ask of you',
        items: [
          { label: 'Your own original work', detail: 'You made it, you hold the rights to it, and the photographs are of that specific piece.' },
          { label: 'Accurate description', detail: 'Condition, dimensions, materials and provenance as they actually are. Overstatement does not survive review and damages the listing later.' },
          { label: 'Availability you can honour', detail: 'A listed piece must be ready to pack once it sells. Tell us in the listing if it needs framing, mounting or a build period first.' },
        ],
      },
      {
        type: 'heading',
        heading: 'What you keep',
        items: [
          { label: 'Copyright', detail: 'Always yours. Listing on Kalivo licenses the reproduction images for the listing, nothing more.' },
          { label: 'Your name on the work', detail: 'Every listing carries the artist name you supply, and the collector sees it on the artwork page and the invoice.' },
          { label: 'Your reserve', detail: 'Negotiation can reach the reserve and no lower.' },
        ],
      },
      {
        type: 'heading',
        heading: 'Getting started',
        body: 'Register as an artist and upload your first piece. If you want a curator to look at a body of work before you commit to listing it — a series, a show, or an archive you want to place — use the contact page with the topic “Selling” and we will look.',
      },
    ],
  },
  {
    slug: 'careers',
    title: 'Careers',
    subtitle: 'How to reach the team',
    intro:
      'Kalivo is a small team and hires slowly. There are no open roles published on this page right now, which is the honest state of things rather than a placeholder.',
    metaDescription: 'Working with Kalivo: current openings, curatorial and operations roles, how to apply.',
    blocks: [
      {
        type: 'heading',
        heading: 'No listings at the moment',
        body: 'We publish an open role here the day it exists. Until then, a considered note is worth more than an application into a form that filters nobody out.',
      },
      {
        type: 'heading',
        heading: 'The kinds of people we end up hiring',
        items: [
          { label: 'Curatorial', detail: 'Background in modern and contemporary work, able to look at a surface and judge condition, authorship claim and presentability in one pass.' },
          { label: 'Operations and logistics', detail: 'Fine-art packing, crating, courier handling and the discipline of getting a one-of-a-kind object to a collector intact.' },
          { label: 'Engineering', detail: 'Marketplace back-end and storefront work: payments, reservations, search and the review pipeline.' },
        ],
      },
      {
        type: 'heading',
        heading: 'Write to us',
        body: 'Use the contact page with the topic “Careers”, say which of the above you fit and link to something that shows it. A portfolio, a catalogue you produced, a shipment you handled, or code you maintain. We reply to anything specific.',
      },
      {
        type: 'heading',
        heading: 'Working arrangements',
        body: 'Curatorial and operations work is done from India; engineering has been distributed. Anything involving a commission, internship or contract arrangement is agreed in writing before work starts.',
      },
    ],
  },
];

const ARTICLES = [
  {
    slug: 'how-kalivo-reviews-an-original',
    title: 'How Kalivo reviews an original before it goes on sale',
    category: 'Curatorial',
    author: 'Kalivo Curatorial Desk',
    excerpt:
      'Every listing on the site has been through the same short pass: is the work what the submission says it is, and is it presentable enough to hang. Here is what that pass looks at.',
    body: `A submission reaches the curatorial desk as a set of photographs and a form filled in by the artist. Nothing about it is trusted by default.

The first question is identity. Does the surface in the photographs match the medium the artist claimed? An acrylic film behaves differently from oil under raking light; a printed panel under varnish is not a painting. The reviewer looks for the tell — impasto that should cast a shadow and does not, a canvas weave that disappears where it should be visible, edges that are too regular for a hand-stretched support.

The second is the claim. Title, year, dimensions and condition are checked against the piece. Dimensions are verified from a scale reference where one was supplied. Provenance is read for dates that do not sit together: a work dated 2021 that is described as having shown in a 2018 group exhibition comes back to the artist for correction before anything is published.

The third is presentability. A damaged corner, a frame that has been knocked, a surface with a repair the artist has not disclosed — none of these make the work less good, but all of them decide whether a collector should receive it without warning. Where the answer is that the buyer must know, the listing has to say so.

If all three pass, the work goes live at the artist's own price with the artist's own reserve below it. If something is unclear, the submission comes back to the artist with a specific note: reshoot the reverse, state the repair, correct the depth. A returned submission is not a rejection, and there is no penalty for resubmitting.

Rejection is reserved for the few cases where a listing cannot be made honest at all: work that is not original, work whose authorship cannot be supported, or imagery that cannot be judged because it is not of the piece being sold.

Collectors see the outcome of that pass on the artwork page — medium, dimensions, condition notes, provenance where supplied, and a certificate number where the artist issues one. That is the whole promise: not an appraisal, not a valuation for insurance, but a documented human check that the object matches its listing before money moves.`,
  },
  {
    slug: 'how-offer-negotiation-works-on-kalivo',
    title: 'How offer negotiation works on Kalivo, step by step',
    category: 'Buying',
    author: 'Kalivo Curatorial Desk',
    excerpt:
      'An offer is a thread with a clock on it, not a shopping-cart discount. Understanding the two windows — 48 hours to be answered, 24 hours to pay — explains most of what happens next.',
    body: `An original can only be sold once, so the negotiation on Kalivo is built around keeping a piece unavailable to nobody until somebody has actually committed.

You submit an offer from the artwork page with a figure and a note. That creates a thread and starts a 48-hour window. The work stays live in the catalogue: an open offer reserves nothing, because an unanswered bid is not a sale.

Within those 48 hours a curator does one of three things. They accept the figure. They counter with a different number, which restarts the window on the counter. Or they decline, usually with a reason — the artist's reserve sits above the offer, the work has already been promised elsewhere, the figure is far enough from market that accepting it would be poor for the artist.

If you are countered, you are looking at a fresh 48-hour window on the counter figure. Accepting it is where the mechanics change: at that point the artwork is reserved to you and a 24-hour purchase window opens. The reservation is what stops a second collector paying for the same canvas while you are at the payment step.

The 24 hours is real. If payment does not complete inside the window, the reservation is released, the listing returns to the catalogue, and the acceptance lapses. A reopened thread starts from your next offer, not from the figure that was agreed.

When payment does complete, the reservation converts into an order. The piece is marked sold, it leaves the open catalogue permanently, and the agreed figure — not the original asking price — is what the invoice shows.

Two practical points follow from this. First, an offer you cannot actually pay within a day is not a harmless gesture; it takes a piece out of circulation for a full day. Second, if you are buying on a decision you have not finished making, withdraw the thread instead of letting it expire. The withdrawal is immediate and visible to the curatorial desk.`,
  },
  {
    slug: 'reading-an-artwork-listing-properly',
    title: 'How to read an artwork listing before you commit',
    category: 'Collecting',
    author: 'Kalivo Editorial',
    excerpt:
      'Most regret purchases come from fields people skim: dimensions without depth, condition written as a formality, and a photograph cropped close enough to hide the frame.',
    body: `A listing is a set of claims. Reading it properly takes about two minutes and prevents the most common disappointment on arrival.

Start with dimensions. Height and width tell you the picture; depth tells you whether it clears a shelf edge, a handrail or a doorway. A framed work can gain four or five centimetres all round. Weight matters when the wall is plasterboard rather than masonry, and it is the number a hanger asks for first.

Then medium and support. Oil on canvas, acrylic on board, pigment on paper — each has different light and humidity behaviour. Paper in particular is the category where a collector should expect a mount and glazing to be part of the conversation before a work is hung in a bright room.

Condition is the field most often treated as a formality. It is not. A stated hairline, a softened corner or a previous repair is information, and a disclosed defect is worth more than a silent one because it tells you the reviewer looked. Ask what is not stated: if a listing describes a work as pristine, look at the photographs for anything that contradicts it.

Provenance and certificate numbers matter most on work bought as an asset. A certificate number ties the piece to a document; provenance ties it to a history. Where a listing carries neither, that is not a defect — a living artist selling their own work rarely has a provenance trail — but it is worth knowing before you insure the piece.

Photographs are the last field to interrogate. Check whether the whole work is in frame or cropped, whether the edge and the reverse are shown, whether there is a scale reference, and whether a detail shot exists of the surface. A video pan answers more questions than three stills, which is why the handbook asks for one.

Finally, price. The asking price is the artist's own figure, and the reserve below it is the floor they will not cross. If two comparable pieces by the same artist sit at a different level, that is usually a real signal about scale, medium or period rather than a mistake to be argued with.`,
  },
];

async function upsertPage(def) {
  const existing = await SitePage.findOne({ slug: def.slug });
  if (existing && !force) {
    console.log(`page kept   ${def.slug} (${existing.published ? 'published' : 'draft'})`);
    return;
  }
  await SitePage.findOneAndUpdate(
    { slug: def.slug },
    { $set: { ...def, published: true, updatedBy: 'seedSiteContent' } },
    { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
  );
  console.log(`page ${existing ? 'rewritten' : 'created'} ${def.slug}`);
}

async function upsertArticle(def) {
  const existing = await Article.findOne({ slug: def.slug });
  if (existing && !force) {
    console.log(`article kept ${def.slug} (${existing.status})`);
    return;
  }
  await Article.findOneAndUpdate(
    { slug: def.slug },
    {
      $set: {
        ...def,
        status: 'published',
        publishedAt: existing && existing.publishedAt ? existing.publishedAt : new Date(),
        updatedBy: 'seedSiteContent',
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
  );
  console.log(`article ${existing ? 'rewritten' : 'created'} ${def.slug}`);
}

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  for (const page of PAGES) await upsertPage(page);
  for (const article of ARTICLES) await upsertArticle(article);
  console.log(`DONE pages=${PAGES.length} articles=${ARTICLES.length}${force ? ' (forced)' : ''}`);
  await mongoose.disconnect();
})().catch((error) => {
  console.error('SEED FAILED', error.message);
  process.exit(1);
});
