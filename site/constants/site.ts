/** Where things are, said once. The app's address can be changed per build (CLIENT_ORIGIN, the first when there are several). */
const SITE = {
  name: 'Restora',
  url: 'https://restora.live',
  appUrl: (process.env.CLIENT_ORIGIN || 'https://app.restora.live').split(',')[0]!.trim().replace(/\/+$/, ''),
  email: 'admin@restora.live',
  /** Restora POS for Windows in Microsoft Store. */
  windowsAppUrl: 'https://apps.microsoft.com/detail/9N7V9CQFPB4H',
  /** International format for links, the local way for people. */
  whatsapp: '923476262068',
  whatsappDisplay: '+92 347 6262068',
  tagline: 'Orders, tables and payments for your restaurant',
  description:
    'Restora runs your restaurant from your phone: guests order from a QR code on their table, staff see a live orders board, and you keep bookings, tabs and customers in one place. It keeps working when the internet doesn\'t. Free for now.',
} as const;

export default SITE;
