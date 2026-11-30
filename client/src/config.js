// Settings baked into the app at build time (Vite exposes only VITE_* variables).

// Appointments are booked on the hospital's separate booking site, not in the HIS.
// Master health checkup: the hospital's free online assessment that suggests a checkup package.
export const HEALTH_CHECKUP_URL = import.meta.env.VITE_HEALTH_CHECKUP_URL || 'https://mh.mapims.edu.in/assessment';

// Patient Feedback System base address: the portal links to /bot, /give?mode=voice and /give under it.
export const FEEDBACK_URL = import.meta.env.VITE_FEEDBACK_URL || 'https://feedback.mapims.edu.in/feedback';

export const APPOINTMENT_URL = import.meta.env.VITE_APPOINTMENT_URL || 'https://adhiparasakthihospitals.com/#book-appointment';

// Hospital website (also hosts the appointment page).
export const HOSPITAL_SITE_URL = (import.meta.env.VITE_HOSPITAL_SITE_URL || '').replace(/\/+$/, '');

// Contact details, taken from the hospital website footer.
export const HOSPITAL = {
  name: 'Adhiparasakthi Hospitals',
  address: 'Melmaruvathur, Kancheepuram District, Tamil Nadu, India 603319',
  tollFree: { label: '1800 599 0999', tel: '18005990999' },
  emergency: { label: '+91 94990 59966', tel: '+919499059966' },
  email: 'contact@mapims.edu.in',
  mapsUrl:
    'https://www.google.com/maps/dir/?api=1&destination=Melmaruvathur+Adhiparasakthi+Institute+of+Medical+Sciences+and+Research,+Melmaruvathur,+Tamil+Nadu+603319',
};
