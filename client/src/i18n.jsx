import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

// Tamil for the portal's headings only: menu, top bar, page titles and subtitles, tabs and card
// headings. Records, field names and messages stay in English, as the hospital writes them.
// A heading without a Tamil entry falls back to English.
const TA = {
  // Menu and top bar
  'Patient Portal': 'நோயாளர் தளம்',
  'My health': 'என் உடல்நலம்',
  Home: 'முகப்பு',
  Visits: 'வருகைகள்',
  Reports: 'அறிக்கைகள்',
  Medicines: 'மருந்துகள்',
  Bills: 'பில்கள்',
  Appointments: 'சந்திப்புகள்',
  'My Records': 'என் பதிவுகள்',
  More: 'மேலும்',
  Language: 'மொழி',
  'Text size': 'எழுத்து அளவு',
  Timeline: 'காலவரிசை',
  'Health timeline': 'உடல்நலக் காலவரிசை',
  'Everything from your hospital records in one place, newest first':
    'உங்கள் மருத்துவமனைப் பதிவுகள் அனைத்தும் ஒரே இடத்தில், புதியவை முதலில்',
  'Latest from your records': 'உங்கள் பதிவுகளில் சமீபத்தியவை',
  'Full timeline': 'முழு காலவரிசை',
  Visit: 'வருகை',
  'Hospital stay': 'மருத்துவமனைத் தங்கல்',
  Scan: 'ஸ்கேன்',
  Surgery: 'அறுவை சிகிச்சை',
  Privacy: 'தனியுரிமை',
  Insurance: 'காப்பீடு',
  'Insurance and government schemes used for your treatment': 'உங்கள் சிகிச்சைக்குப் பயன்படுத்திய காப்பீடு மற்றும் அரசுத் திட்டங்கள்',
  'Visits and stays covered': 'காப்பீடு பயன்பட்ட வருகைகள் மற்றும் தங்கல்கள்',
  'How the patient portal handles your information': 'நோயாளர் தளம் உங்கள் தகவல்களை எவ்வாறு கையாள்கிறது',
  'Past consultations': 'முந்தைய ஆலோசனைகள்',
  'Book a consultation and see your past visits to the doctor': 'மருத்துவ ஆலோசனைக்கு முன்பதிவு செய்து, முந்தைய வருகைகளைப் பாருங்கள்',
  'Your visits, reports and medicines from the hospital': 'மருத்துவமனையில் உங்கள் வருகைகள், அறிக்கைகள் மற்றும் மருந்துகள்',
  Services: 'சேவைகள்',
  'AI Health Insights': 'AI உடல்நல ஆய்வு',
  'AI Insights': 'AI ஆய்வு',
  'Your reports explained in simple words, with a health checkup suggestion':
    'உங்கள் அறிக்கைகளின் எளிய விளக்கமும், உடல் பரிசோதனைப் பரிந்துரையும்',
  'Health checkup': 'முழு உடல் பரிசோதனை',
  'Give feedback': 'கருத்து தெரிவிக்க',
  Account: 'கணக்கு',
  'My details': 'என் விவரங்கள்',
  'Book appointment': 'சந்திப்பு முன்பதிவு',
  Book: 'முன்பதிவு',
  'Emergency call': 'அவசர அழைப்பு',
  'Sign out': 'வெளியேறு',

  // Home
  'Good morning': 'காலை வணக்கம்',
  'Good afternoon': 'மதிய வணக்கம்',
  'Good evening': 'மாலை வணக்கம்',
  'Book an appointment': 'சந்திப்பு முன்பதிவு செய்ய',
  'View reports': 'அறிக்கைகளைப் பார்க்க',
  'Lab tests ready': 'தயாரான ஆய்வக முடிவுகள்',
  'Lab tests in progress': 'நடைபெறும் ஆய்வகப் பரிசோதனைகள்',
  'Scans reported': 'அறிக்கை வந்த ஸ்கேன்கள்',
  'Hospital visits': 'மருத்துவமனை வருகைகள்',
  'Last visit': 'கடைசி வருகை',
  'All visits': 'அனைத்து வருகைகள்',
  'Latest bill': 'சமீபத்திய பில்',
  'All bills': 'அனைத்து பில்கள்',
  'Recent reports': 'சமீபத்திய அறிக்கைகள்',
  'All reports': 'அனைத்து அறிக்கைகள்',
  'Need help?': 'உதவி தேவையா?',
  'Reports awaiting completion': 'நிறைவடையாத அறிக்கைகள்',

  // Page titles and subtitles
  'Your outpatient (OP) visits, inpatient (IP) stays and surgeries':
    'உங்கள் புறநோயாளர் (OP) வருகைகள், உள்நோயாளர் (IP) தங்கல்கள் மற்றும் அறுவை சிகிச்சைகள்',
  'Lab tests, scans, physiotherapy and documents from your hospital stays':
    'ஆய்வகப் பரிசோதனைகள், ஸ்கேன்கள், பிசியோதெரபி மற்றும் மருத்துவமனை தங்கல் ஆவணங்கள்',
  'Medicines prescribed by your doctors and given by the hospital pharmacy':
    'உங்கள் மருத்துவர்கள் பரிந்துரைத்த மற்றும் மருத்துவமனை மருந்தகம் வழங்கிய மருந்துகள்',
  'Bills & payments': 'பில்கள் மற்றும் கட்டணங்கள்',
  'Hospital bills and the payments you have made': 'மருத்துவமனை பில்கள் மற்றும் நீங்கள் செலுத்திய தொகைகள்',
  'As recorded at the hospital': 'மருத்துவமனையில் பதிவு செய்யப்பட்டபடி',

  // Tabs
  'Visits & stays': 'வருகைகள் & தங்கல்கள்',
  Surgeries: 'அறுவை சிகிச்சைகள்',
  'Hospital stays': 'மருத்துவமனை தங்கல்கள்',
  'Lab tests': 'ஆய்வகப் பரிசோதனைகள்',
  'Scans & X-rays': 'ஸ்கேன் & எக்ஸ்-ரே',
  Physiotherapy: 'பிசியோதெரபி',
  Prescribed: 'பரிந்துரைக்கப்பட்டவை',
  'Free from pharmacy': 'மருந்தகத்தில் இலவசம்',
  Payments: 'செலுத்திய தொகைகள்',
  'menu:Payments': 'கட்டணங்கள்',
  Pharmacy: 'மருந்தகம்',

  // My details
  Personal: 'தனிப்பட்ட விவரங்கள்',
  Contact: 'தொடர்பு விவரங்கள்',
};

const KEY = 'aph-lang';
const LangContext = createContext({ lang: 'en', setLang: () => {}, t: (s) => s });

export function LangProvider({ children }) {
  const [lang, setLangState] = useState(() => {
    try { return localStorage.getItem(KEY) === 'ta' ? 'ta' : 'en'; } catch { return 'en'; }
  });

  const setLang = useCallback((next) => {
    setLangState(next);
    try { localStorage.setItem(KEY, next); } catch { /* storage blocked: choice lasts for this visit */ }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang === 'ta' ? 'ta' : 'en';
  }, [lang]);

  // `key` picks a different Tamil word for the same English heading (menu "Payments" vs the tab).
  const t = useCallback((s, key) => (lang === 'ta' && s && (TA[key] || TA[s])) || s, [lang]);
  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useLang() {
  return useContext(LangContext);
}

// One button that switches to the other language; it is labelled in the language it switches to.
export function LangToggle({ className = '' }) {
  const { lang, setLang } = useLang();
  const toTamil = lang !== 'ta';
  return (
    <button
      type="button"
      className={`lang-toggle ${className}`}
      onClick={() => setLang(toTamil ? 'ta' : 'en')}
      lang={toTamil ? 'ta' : 'en'}
      aria-label={toTamil ? 'தமிழில் தலைப்புகள் (Show headings in Tamil)' : 'Show headings in English'}
    >
      {toTamil ? 'தமிழ்' : 'English'}
    </button>
  );
}
