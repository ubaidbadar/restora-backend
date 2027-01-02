/** Questions owners ask before they start. Shown on Home and Pricing, and given to search engines as an FAQ. */
const FAQS = [
  { q: 'How much does Restora cost?', a: 'Nothing right now. Restora is free while we grow, with no card needed. If paid plans come later, you will hear from us well before anything changes, and your data stays yours.' },
  { q: 'Does it work without internet?', a: 'Yes. New orders are saved on the device and sent when the connection returns. With Restora POS on the counter PC, waiters\' phones also send orders to it over your own Wi-Fi, so the kitchen slip still prints.' },
  { q: 'Which devices do I need?', a: 'Any Android phone, iPhone, tablet or computer you already have. There is nothing to buy. The web app opens in any browser, and the phone app is for staff on the move.' },
  { q: 'Can guests order from their table?', a: 'Yes. Each table has its own QR code. Guests open your menu on their phone, send their order, call a waiter or ask for the bill. The order shows on your staff\'s board at once, and they accept it.' },
  { q: 'Can I take table bookings?', a: 'Yes. Add a booking with the time, party size and table, see the day\'s bookings at a glance, and mark guests seated when they arrive.' },
  { q: 'Can it print kitchen slips and receipts?', a: 'Yes. Install Restora POS, our free Windows app, on the PC your printers are connected to, and every new order prints its kitchen slip by itself, even offline. Receipts carry your logo. Without it, you can print any slip from the browser.' },
  { q: 'Can Restora look like my restaurant?', a: 'Yes. Choose one of six themes, each with a light and a dark version, and add your logo. Everyone in your restaurant sees the same look, and your logo prints on receipts.' },
  { q: 'Can I bring my existing customer list?', a: 'Yes. Import your customers from a spreadsheet, and Restora matches their numbers so nobody is saved twice.' },
  { q: 'Is my data safe?', a: 'Every person signs in with their own account, sees only what their role allows, and changes like payments and tabs are recorded with who made them.' },
  { q: 'Which countries does Restora work in?', a: 'Any country. You choose your country when you sign up, and your currency, time zone and phone numbers follow it. Names, notes and dishes can be written in any language.' },
  { q: 'How do I get help?', a: 'Message us on WhatsApp at +92 347 6262068 or email admin@restora.live. We help you set up your menu and tables if you like.' },
] as const;

export default FAQS;
