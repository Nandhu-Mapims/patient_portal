import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { forgetApi, useApi } from '../useApi.js';
import { PageHeader, Section } from '../components/ui.jsx';
import { BookLink } from '../components/Layout.jsx';
import { Icon } from '../components/icons.jsx';
import { useLang } from '../i18n.jsx';
import { HOSPITAL } from '../config.js';
import { fmtDate, fmtMoney } from '../format.js';

// AI Health Insights: the rule-based checkup suggestion (always shown), the AI's plain-language
// explanation of the patient's records (only after consent), and exactly what the AI is given.
// Everything on this page is in English or Tamil (the patient's language choice); records such as test
// names and the suggestion's reasons stay as the hospital writes them. The Tamil needs a native review.

const PATH = '/me/insights';

const TA = {
  'Recent results outside safe limits': 'பாதுகாப்பான வரம்பைத் தாண்டிய சமீபத்திய முடிவுகள்',
  "These results were outside the laboratory's safe limits. If you have not already discussed them with your doctor, please contact the hospital.":
    'இந்த முடிவுகள் ஆய்வகத்தின் பாதுகாப்பான வரம்புகளுக்கு வெளியே இருந்தன. இதுவரை உங்கள் மருத்துவரிடம் பேசவில்லை என்றால், மருத்துவமனையைத் தொடர்பு கொள்ளுங்கள்.',
  'Help desk': 'உதவி மையம்',
  Emergency: 'அவசரம்',
  'Your reports explained': 'உங்கள் அறிக்கைகளின் விளக்கம்',
  'Suggested health checkup': 'பரிந்துரைக்கப்படும் உடல் பரிசோதனை',
  'Why this package': 'இந்தத் தொகுப்பு ஏன்',
  'Suggested add-on tests': 'பரிந்துரைக்கப்படும் கூடுதல் பரிசோதனைகள்',
  "What's included": 'இதில் அடங்கியவை',
  'Before you come': 'வருவதற்கு முன்',
  'Reports ready by': 'அறிக்கைகள் தயாராகும் நேரம்',
  'Book this checkup': 'இந்தப் பரிசோதனைக்கு முன்பதிவு',
  'About health checkups': 'உடல் பரிசோதனைகள் பற்றி',
  'Last health checkup': 'கடைசி உடல் பரிசோதனை',
  'This is a suggestion based on your hospital records. It is not a diagnosis.':
    'இது உங்கள் மருத்துவமனைப் பதிவுகளின் அடிப்படையிலான பரிந்துரை மட்டுமே. இது நோயறிதல் அல்ல.',
  'Health checkup packages are for adults aged 18 and above.': 'உடல் பரிசோதனைத் தொகுப்புகள் 18 வயதும் அதற்கு மேற்பட்டவர்களுக்கும் உரியவை.',
  'You are in hospital now. A checkup suggestion will be shown after you are discharged.':
    'நீங்கள் தற்போது மருத்துவமனையில் உள்ளீர்கள். வீடு திரும்பிய பின் பரிசோதனைப் பரிந்துரை காட்டப்படும்.',
  'You are under regular specialist care, so your doctor already arranges the tests you need. A routine checkup package is not suggested.':
    'நீங்கள் வழக்கமான சிறப்பு மருத்துவக் கவனிப்பில் உள்ளீர்கள்; உங்களுக்குத் தேவையான பரிசோதனைகளை உங்கள் மருத்துவரே ஏற்பாடு செய்கிறார். வழக்கமான பரிசோதனைத் தொகுப்பு பரிந்துரைக்கப்படவில்லை.',
  'During pregnancy, your obstetrician arranges the tests you need. A routine checkup package is not suggested now.':
    'கர்ப்ப காலத்தில் உங்களுக்குத் தேவையான பரிசோதனைகளை உங்கள் மகப்பேறு மருத்துவர் ஏற்பாடு செய்வார். தற்போது வழக்கமான பரிசோதனைத் தொகுப்பு பரிந்துரைக்கப்படவில்லை.',
  'Before we start': 'தொடங்குவதற்கு முன்',
  'Your test results, vitals (BP, pulse, weight), medicines, departments visited and hospital stays are sent to an AI service (Google Gemini) to write a simple explanation.':
    'உங்கள் பரிசோதனை முடிவுகள், உடல் அளவீடுகள் (இரத்த அழுத்தம், நாடித்துடிப்பு, எடை), மருந்துகள், சென்ற துறைகள் மற்றும் மருத்துவமனை தங்கல்கள், எளிய விளக்கம் எழுதுவதற்காக ஒரு AI சேவைக்கு (Google Gemini) அனுப்பப்படும்.',
  'Your name, UHID, phone number, address and visit numbers are never sent. Dates are sent as month and year only.':
    'உங்கள் பெயர், UHID, தொலைபேசி எண், முகவரி மற்றும் வருகை எண்கள் ஒருபோதும் அனுப்பப்படாது. தேதிகள் மாதம் மற்றும் ஆண்டாக மட்டுமே அனுப்பப்படும்.',
  'The explanation is saved in the portal so you can read it again. You can stop at any time; this deletes the saved explanation.':
    'விளக்கத்தை மீண்டும் படிக்க, அது தளத்தில் சேமிக்கப்படும். நீங்கள் எப்போது வேண்டுமானாலும் நிறுத்தலாம்; அப்போது சேமித்த விளக்கம் நீக்கப்படும்.',
  'The explanation is written by AI and may contain mistakes. It is not a diagnosis and does not replace your doctor.':
    'இந்த விளக்கம் AI-யால் எழுதப்படுகிறது; இதில் தவறுகள் இருக்கலாம். இது நோயறிதல் அல்ல; உங்கள் மருத்துவருக்கு மாற்றும் அல்ல.',
  'See exactly what is shared': 'பகிரப்படும் தகவல்களைப் பார்க்க',
  'I understand and agree': 'புரிந்துகொண்டேன், ஒப்புக்கொள்கிறேன்',
  'Agree and continue': 'ஒப்புக்கொண்டு தொடர',
  'Get a simple explanation of your test results, what to keep an eye on, and questions to ask your doctor.':
    'உங்கள் பரிசோதனை முடிவுகளின் எளிய விளக்கம், கவனிக்க வேண்டியவை, மருத்துவரிடம் கேட்க வேண்டிய கேள்விகள் ஆகியவற்றைப் பெறுங்கள்.',
  'Explain my reports': 'என் அறிக்கைகளை விளக்கு',
  'Analysing your records…': 'உங்கள் பதிவுகள் ஆய்வு செய்யப்படுகின்றன…',
  'This usually takes 15 to 60 seconds. Please keep this page open.':
    'இதற்கு பொதுவாக 15 முதல் 60 வினாடிகள் ஆகும். இந்தப் பக்கத்தைத் திறந்தே வைத்திருங்கள்.',
  'Things to keep an eye on': 'கவனிக்க வேண்டியவை',
  'Good news': 'நல்ல செய்திகள்',
  'Why this checkup suits you': 'இந்தப் பரிசோதனை உங்களுக்கு ஏன் பொருந்தும்',
  'Questions to ask your doctor': 'உங்கள் மருத்துவரிடம் கேட்க வேண்டிய கேள்விகள்',
  'Based on': 'அடிப்படை',
  'You have new results since this explanation.': 'இந்த விளக்கத்திற்குப் பிறகு உங்களுக்குப் புதிய முடிவுகள் வந்துள்ளன.',
  'Update explanation': 'விளக்கத்தைப் புதுப்பி',
  'A new explanation can be made once a day. Please try again tomorrow.':
    'புதிய விளக்கம் நாளொன்றுக்கு ஒருமுறை மட்டுமே. நாளை மீண்டும் முயற்சிக்கவும்.',
  'The AI service is not responding right now. Please try again later.':
    'AI சேவை தற்போது பதிலளிக்கவில்லை. சிறிது நேரம் கழித்து முயற்சிக்கவும்.',
  'The Tamil explanation is not available yet, so it is shown in English.':
    'தமிழ் விளக்கம் இன்னும் கிடைக்கவில்லை; ஆங்கிலத்தில் காட்டப்படுகிறது.',
  'Some parts could not be translated and are shown in English.': 'சில பகுதிகள் மொழிபெயர்க்கப்படாததால் ஆங்கிலத்தில் உள்ளன.',
  'Stop AI analysis and delete my explanation': 'AI ஆய்வை நிறுத்தி, என் விளக்கத்தை நீக்கு',
  'Stop the AI analysis? Your saved explanation will be deleted.': 'AI ஆய்வை நிறுத்தவா? சேமித்த விளக்கம் நீக்கப்படும்.',
  'The AI explanation is not available yet.': 'AI விளக்கம் இன்னும் கிடைக்கவில்லை.',
  'The AI explanation is not available for your records at the moment.': 'உங்கள் பதிவுகளுக்கு AI விளக்கம் தற்போது கிடைக்கவில்லை.',
  'Could not save your choice. Please try again.': 'உங்கள் தேர்வைச் சேமிக்க முடியவில்லை. மீண்டும் முயற்சிக்கவும்.',
  'Some records could not be loaded right now, so the explanation and suggestion may be incomplete.':
    'சில பதிவுகளை இப்போது ஏற்ற முடியவில்லை; எனவே விளக்கமும் பரிந்துரையும் முழுமையாக இல்லாமல் இருக்கலாம்.',
  'What the AI sees': 'AI பார்க்கும் தகவல்கள்',
  "Only these details are sent. Never your name, UHID, phone number, address, visit numbers or doctors' names.":
    'இந்த விவரங்கள் மட்டுமே அனுப்பப்படும். உங்கள் பெயர், UHID, தொலைபேசி எண், முகவரி, வருகை எண்கள் அல்லது மருத்துவர்களின் பெயர்கள் ஒருபோதும் அனுப்பப்படாது.',
  'Age and sex': 'வயது மற்றும் பாலினம்',
  'Lab results': 'ஆய்வக முடிவுகள்',
  Vitals: 'உடல் அளவீடுகள்',
  Medicines: 'மருந்துகள்',
  'Departments visited': 'சென்ற துறைகள்',
  'Hospital stays': 'மருத்துவமனை தங்கல்கள்',
  'Outpatient diagnoses': 'புறநோயாளர் நோயறிதல்கள்',
  Scans: 'ஸ்கேன்கள்',
  'Past health checkups': 'முந்தைய உடல் பரிசோதனைகள்',
  'Currently admitted': 'தற்போது மருத்துவமனையில் உள்ளார்',
  'only during hospital stay': 'மருத்துவமனை தங்கலின் போது மட்டும்',
  visits: 'வருகைகள்',
  years: 'வயது',
  Female: 'பெண்',
  Male: 'ஆண்',
  'Written by AI on': 'AI எழுதிய தேதி',
  'It may contain mistakes and is not a diagnosis. Please discuss it with your doctor.':
    'இதில் தவறுகள் இருக்கலாம்; இது நோயறிதல் அல்ல. உங்கள் மருத்துவரிடம் கலந்து பேசுங்கள்.',
  'Nothing in this section yet.': 'இந்தப் பகுதியில் இன்னும் எதுவும் இல்லை.',
  'Blood pressure': 'இரத்த அழுத்தம்',
  Pulse: 'நாடித்துடிப்பு',
  Weight: 'எடை',
  'Hospital stay': 'மருத்துவமனை தங்கல்',
  days: 'நாட்கள்',
};

// Month and year from 'YYYY-MM' or a date, in the reader's language.
function fmtMonth(v, lang) {
  const m = /^(\d{4})-(\d{2})/.exec(String(v || ''));
  if (!m) return '';
  return new Date(Date.UTC(+m[1], +m[2] - 1, 1)).toLocaleDateString(lang === 'ta' ? 'ta-IN' : 'en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function useTx() {
  const { lang } = useLang();
  const tx = (s) => (lang === 'ta' && TA[s]) || s;
  return { lang, tx };
}

// Short readable names for the record ids the AI cites (L1 = a lab test, M2 = a medicine ...).
function evidenceNames(view, lang, tx) {
  const m = new Map();
  for (const t of view.labResults) m.set(t.id, t.test);
  for (const v of view.vitals) m.set(v.id, `${v.bp ? tx('Blood pressure') : tx('Vitals')} ${fmtMonth(v.month, lang)}`);
  for (const x of view.medicines) m.set(x.id, x.name);
  for (const x of view.departmentsVisited) m.set(x.id, x.department);
  for (const x of view.hospitalStays) m.set(x.id, `${tx('Hospital stay')} ${fmtMonth(x.month, lang)}`);
  for (const x of view.outpatientDiagnoses) m.set(x.id, x.diagnosis);
  for (const x of view.scans) m.set(x.id, x.scan);
  for (const x of view.healthCheckups) m.set(x.id, x.package);
  return m;
}

export default function AIInsights() {
  const q = useApi(PATH);
  return (
    <>
      <PageHeader title="AI Health Insights" subtitle="Your reports explained in simple words, with a health checkup suggestion" />
      <Section q={q} isEmpty={() => false}>
        {(d) => <Insights data={d} />}
      </Section>
    </>
  );
}

function Insights({ data }) {
  const { lang, tx } = useTx();
  const [consent, setConsent] = useState(data.consent);
  const [analysis, setAnalysis] = useState(data.analysis);
  const names = evidenceNames(data.aiView, lang, tx);
  const s = data.suggestion;

  return (
    <div className="ai-page">
      {data.unavailable?.length > 0 && (
        <div className="notice notice-info" role="status">
          <Icon name="info" size={18} />
          <span>{tx('Some records could not be loaded right now, so the explanation and suggestion may be incomplete.')}</span>
        </div>
      )}
      <Notices notices={s.notices} />
      <div className="ai-grid">
        <Explanation
          data={data}
          consent={consent}
          analysis={analysis}
          names={names}
          onConsent={(c) => { setConsent(c); if (!c.agreed) setAnalysis(null); forgetApi(PATH); }}
          onAnalysis={(a) => { setAnalysis(a); forgetApi(PATH); }}
        />
        <Checkup s={s} info={data.catalogue} />
      </div>
      <WhatAiSees view={data.aiView} />
    </div>
  );
}

// Results in the last 30 days beyond the lab's own critical limits (from the rules, not the AI).
function Notices({ notices }) {
  const { tx } = useTx();
  if (!notices?.length) return null;
  return (
    <section className="ai-urgent" role="alert">
      <div className="ai-urgent-head">
        <Icon name="alert" size={20} />
        <h2>{tx('Recent results outside safe limits')}</h2>
      </div>
      <ul className="plain ai-urgent-list">
        {notices.map((n) => (
          <li key={`${n.test}-${n.date}`}>
            <strong>{n.test}</strong> {n.value}{n.unit ? ` ${n.unit}` : ''}
            <span className="muted small"> · {fmtDate(n.date)}</span>
          </li>
        ))}
      </ul>
      <p>{tx("These results were outside the laboratory's safe limits. If you have not already discussed them with your doctor, please contact the hospital.")}</p>
      <div className="ai-urgent-calls">
        <a href={`tel:${HOSPITAL.tollFree.tel}`} className="btn btn-secondary btn-sm">
          <Icon name="phone" size={16} />
          {tx('Help desk')} {HOSPITAL.tollFree.label}
        </a>
        <a href={`tel:${HOSPITAL.emergency.tel}`} className="btn btn-primary btn-sm">
          <Icon name="phone" size={16} />
          {tx('Emergency')} {HOSPITAL.emergency.label}
        </a>
      </div>
    </section>
  );
}

// --- The AI explanation ----------------------------------------------------------------------

function Explanation({ data, consent, analysis, names, onConsent, onAnalysis }) {
  const { tx } = useTx();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const a = await api(`${PATH}/analysis`, { method: 'POST' });
      onAnalysis(a);
      if (a.limited) setNote('A new explanation can be made once a day. Please try again tomorrow.');
    } catch (err) {
      if (err.code === 'CONSENT_REQUIRED') onConsent({ agreed: false });
      setError(err.code === 'AI_LIMIT' ? 'A new explanation can be made once a day. Please try again tomorrow.'
        : err.code === 'PRIVACY_BLOCKED' ? 'The AI explanation is not available for your records at the moment.'
          : 'The AI service is not responding right now. Please try again later.');
    } finally {
      setBusy(false);
    }
  };

  const setAgree = async (agree) => {
    setError(null);
    try {
      onConsent(await api(`${PATH}/consent`, { method: 'POST', body: { agree } }));
      return true;
    } catch {
      setError('Could not save your choice. Please try again.');
      return false;
    }
  };

  let body;
  if (!data.ai.enabled) body = <p className="muted">{tx('The AI explanation is not available yet.')}</p>;
  else if (!data.privacy.ok) body = <p className="muted">{tx('The AI explanation is not available for your records at the moment.')}</p>;
  else if (!consent.agreed) body = <Consent onAgree={() => setAgree(true)} />;
  else if (busy) body = <Waiting />;
  else if (!analysis) {
    body = (
      <div className="ai-start">
        <p>{tx('Get a simple explanation of your test results, what to keep an eye on, and questions to ask your doctor.')}</p>
        <button type="button" className="btn btn-primary" onClick={run}>
          <Icon name="sparkles" size={18} />
          {tx('Explain my reports')}
        </button>
      </div>
    );
  } else {
    body = <Analysis a={analysis} names={names} onRefresh={run} />;
  }

  return (
    <section className="card ai-explain" aria-busy={busy}>
      <div className="card-head">
        <h2 className="ai-title"><span className="ai-title-icon"><Icon name="sparkles" size={18} /></span>{tx('Your reports explained')}</h2>
      </div>
      {error && <div className="notice notice-wait" role="alert"><Icon name="alert" size={18} /><span>{tx(error)}</span></div>}
      {note && <div className="notice notice-info" role="status"><Icon name="info" size={18} /><span>{tx(note)}</span></div>}
      {body}
      {consent.agreed && !busy && (
        <button
          type="button"
          className="ai-withdraw"
          onClick={() => window.confirm(tx('Stop the AI analysis? Your saved explanation will be deleted.')) && setAgree(false)}
        >
          {tx('Stop AI analysis and delete my explanation')}
        </button>
      )}
    </section>
  );
}

function Consent({ onAgree }) {
  const { tx } = useTx();
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const points = [
    'Your test results, vitals (BP, pulse, weight), medicines, departments visited and hospital stays are sent to an AI service (Google Gemini) to write a simple explanation.',
    'Your name, UHID, phone number, address and visit numbers are never sent. Dates are sent as month and year only.',
    'The explanation is saved in the portal so you can read it again. You can stop at any time; this deletes the saved explanation.',
    'The explanation is written by AI and may contain mistakes. It is not a diagnosis and does not replace your doctor.',
  ];
  return (
    <div className="ai-consent">
      <h3>{tx('Before we start')}</h3>
      <ul className="plain ai-consent-list">
        {points.map((p) => (
          <li key={p}><Icon name="check" size={16} /><span>{tx(p)}</span></li>
        ))}
      </ul>
      <a href="#ai-sees" className="small">{tx('See exactly what is shared')}</a>
      <label className="ai-check">
        <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
        <span>{tx('I understand and agree')}</span>
      </label>
      <button
        type="button"
        className="btn btn-primary"
        disabled={!checked || saving}
        onClick={async () => { setSaving(true); if (!(await onAgree())) setSaving(false); }}
      >
        {tx('Agree and continue')}
      </button>
    </div>
  );
}

function Waiting() {
  const { tx } = useTx();
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setSecs((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="ai-waiting" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <strong>{tx('Analysing your records…')}</strong>
      <span className="muted small">{tx('This usually takes 15 to 60 seconds. Please keep this page open.')}</span>
      <span className="muted small ai-secs" aria-hidden="true">{secs}s</span>
    </div>
  );
}

// Tamil when chosen and available; any part not translated falls back to the English.
function inLanguage(a, lang) {
  const ta = lang === 'ta' ? a.ta : null;
  const pick = (t, e) => (ta && t) || e;
  return {
    summary: pick(ta?.summary, a.en.summary),
    checkupWhy: pick(ta?.checkupWhy, a.en.checkupWhy),
    watch: a.en.watch.map((w, i) => ({ ...w, title: pick(ta?.watch?.[i]?.title, w.title), explanation: pick(ta?.watch?.[i]?.explanation, w.explanation) })),
    goodNews: a.en.goodNews.map((w, i) => ({ ...w, title: pick(ta?.goodNews?.[i]?.title, w.title), explanation: pick(ta?.goodNews?.[i]?.explanation, w.explanation) })),
    questions: a.en.questions.map((x, i) => pick(ta?.questions?.[i], x)),
  };
}

function Analysis({ a, names, onRefresh }) {
  const { lang, tx } = useTx();
  const v = inLanguage(a, lang);
  return (
    <div className="ai-analysis" lang={lang === 'ta' && a.ta ? 'ta' : 'en'}>
      {lang === 'ta' && !a.ta && <p className="hint"><Icon name="info" size={16} />{tx('The Tamil explanation is not available yet, so it is shown in English.')}</p>}
      {lang === 'ta' && a.ta && a.ta.complete === false && <p className="hint"><Icon name="info" size={16} />{tx('Some parts could not be translated and are shown in English.')}</p>}

      {v.summary && <p className="ai-summary">{v.summary}</p>}
      <Points title="Things to keep an eye on" items={v.watch} tone="wait" icon="alert" names={names} />
      <Points title="Good news" items={v.goodNews} tone="ok" icon="check" names={names} />
      {v.checkupWhy && (
        <div className="ai-block">
          <h3>{tx('Why this checkup suits you')}</h3>
          <p>{v.checkupWhy}</p>
        </div>
      )}
      {v.questions.length > 0 && (
        <div className="ai-block">
          <h3>{tx('Questions to ask your doctor')}</h3>
          <ol className="ai-questions">
            {v.questions.map((x) => <li key={x}>{x}</li>)}
          </ol>
        </div>
      )}

      {a.outdated && (
        <div className="notice notice-info ai-outdated">
          <Icon name="refresh" size={18} />
          <span>{tx('You have new results since this explanation.')}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRefresh}>{tx('Update explanation')}</button>
        </div>
      )}
      <p className="hint hint-foot">
        <Icon name="info" size={16} />
        <span>{tx('Written by AI on')} {fmtDate(String(a.createdAt).slice(0, 10))}. {tx('It may contain mistakes and is not a diagnosis. Please discuss it with your doctor.')}</span>
      </p>
    </div>
  );
}

function Points({ title, items, tone, icon, names }) {
  const { tx } = useTx();
  if (!items.length) return null;
  return (
    <div className="ai-block">
      <h3>{tx(title)}</h3>
      <ul className="plain ai-points">
        {items.map((p) => (
          <li key={p.title} className="ai-point">
            <span className={`mini-icon tone-${tone}`}><Icon name={icon} size={16} /></span>
            <div>
              <strong>{p.title}</strong>
              <p>{p.explanation}</p>
              {p.evidence?.length > 0 && (
                <p className="ai-evidence">
                  <span className="muted small">{tx('Based on')}:</span>
                  {p.evidence.map((id) => names.get(id)).filter(Boolean).map((n) => <span key={n} className="chip">{n}</span>)}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// --- Checkup suggestion (fixed rules) ---------------------------------------------------------

const NOT_APPLICABLE = {
  under_18: 'Health checkup packages are for adults aged 18 and above.',
  admitted: 'You are in hospital now. A checkup suggestion will be shown after you are discharged.',
  specialist_care: 'You are under regular specialist care, so your doctor already arranges the tests you need. A routine checkup package is not suggested.',
  pregnancy: 'During pregnancy, your obstetrician arranges the tests you need. A routine checkup package is not suggested now.',
};

function Checkup({ s, info }) {
  const { lang, tx } = useTx();
  const last = s.lastCheckup;
  const lastLine = last && (
    <p className="muted small ai-last">
      {tx('Last health checkup')}: {fmtMonth(last.date, lang)} · {last.name}
    </p>
  );

  let body;
  if (s.status === 'recent') {
    body = (
      <>
        <div className="ai-recent">
          <span className="mini-icon tone-ok"><Icon name="check" size={16} /></span>
          <p>
            {lang === 'ta'
              ? `${fmtMonth(last?.date, lang)} இல் நீங்கள் உடல் பரிசோதனை செய்துள்ளீர்கள். அடுத்த பரிசோதனை ${fmtMonth(s.nextDue, lang)} முதல் பரிந்துரைக்கப்படுகிறது.`
              : `You had a health checkup in ${fmtMonth(last?.date, lang)}. The next one is suggested from ${fmtMonth(s.nextDue, lang)}.`}
          </p>
        </div>
        {lastLine}
      </>
    );
  } else if (s.status === 'not_applicable') {
    body = (
      <>
        <p>{tx(NOT_APPLICABLE[s.statusReason] || '')}</p>
        {s.reasons.length > 0 && <Reasons reasons={s.reasons} />}
      </>
    );
  } else if (s.package) {
    const p = s.package;
    body = (
      <>
        <div className="ai-pkg">
          <span className="ai-pkg-icon"><Icon name="heart" size={22} /></span>
          <span className="ai-pkg-text">
            <strong>{p.name}</strong>
            <span className="muted small block">{[p.category, p.duration].filter(Boolean).join(' · ')}</span>
          </span>
          {p.price != null && <span className="ai-pkg-price">{fmtMoney(p.price).replace(/\.00$/, '')}</span>}
        </div>

        <h3>{tx('Why this package')}</h3>
        <Reasons reasons={s.reasons} />

        {s.addons.length > 0 && (
          <>
            <h3>{tx('Suggested add-on tests')}</h3>
            <ul className="plain ai-addons">
              {s.addons.map((a) => (
                <li key={a.id}>
                  <span>
                    <strong>{a.name}</strong>
                    {a.reason?.text && <span className="muted small block">{a.reason.text}</span>}
                  </span>
                  {a.price != null && <span className="nowrap">{fmtMoney(a.price).replace(/\.00$/, '')}</span>}
                </li>
              ))}
            </ul>
          </>
        )}

        {p.includes.length > 0 && (
          <details className="ai-includes">
            <summary>
              {tx("What's included")} ({p.includes.length})
              <Icon name="chevronDown" size={16} />
            </summary>
            <ul>{p.includes.map((i) => <li key={i}>{i}</li>)}</ul>
          </details>
        )}

        {(p.fasting || info.reportingTime) && (
          <div className="notice notice-wait ai-before">
            <Icon name="clock" size={18} />
            <span>
              <strong className="block">{tx('Before you come')}</strong>
              {p.fasting && p.instructions}
              {info.reportingTime && <span className="block">{tx('Reports ready by')}: {info.reportingTime}</span>}
            </span>
          </div>
        )}
        {lastLine}
        <div className="ai-actions">
          <BookLink className="btn btn-primary">
            <Icon name="calendarPlus" size={18} />
            {tx('Book this checkup')}
          </BookLink>
          <Link to="/health-checkup" className="btn btn-secondary">{tx('About health checkups')}</Link>
        </div>
      </>
    );
  }

  return (
    <section className="card ai-checkup">
      <div className="card-head"><h2>{tx('Suggested health checkup')}</h2></div>
      {body}
      <p className="hint hint-foot">
        <Icon name="info" size={16} />
        <span>{tx('This is a suggestion based on your hospital records. It is not a diagnosis.')}</span>
      </p>
    </section>
  );
}

function Reasons({ reasons }) {
  return (
    <ul className="plain ai-reasons">
      {reasons.map((r) => (
        <li key={r.text}><Icon name="check" size={16} /><span>{r.text}</span></li>
      ))}
    </ul>
  );
}

// --- Exactly what the AI is given --------------------------------------------------------------

function WhatAiSees({ view }) {
  const { lang, tx } = useTx();
  const m = (v) => fmtMonth(v, lang);
  const groups = [
    {
      title: 'Lab results', items: view.labResults.map((t) => {
        const r = t.results[0];
        return { key: t.id, main: t.test, side: r ? `${r.value}${t.unit ? ` ${t.unit}` : ''}${r.flag ? ` (${r.flag})` : ''} · ${m(r.month)}` : '' };
      }),
    },
    {
      title: 'Vitals', items: view.vitals.map((v) => ({
        key: v.id,
        main: m(v.month),
        side: [v.bp && `${tx('Blood pressure')} ${v.bp}`, v.pulse && `${tx('Pulse')} ${v.pulse}`, v.weightKg && `${tx('Weight')} ${v.weightKg} kg`, v.spo2 && `SpO₂ ${v.spo2}%`].filter(Boolean).join(' · '),
      })),
    },
    { title: 'Medicines', items: view.medicines.map((x) => ({ key: x.id, main: x.name, side: x.onlyDuringHospitalStay ? tx('only during hospital stay') : `${m(x.firstPrescribed)} – ${m(x.lastPrescribed)}` })) },
    { title: 'Departments visited', items: view.departmentsVisited.map((x) => ({ key: x.id, main: x.department, side: `${x.visits} ${tx('visits')} · ${m(x.lastVisit)}` })) },
    {
      title: 'Hospital stays', items: view.hospitalStays.map((x) => ({
        key: x.id,
        main: [x.department, ...(x.surgeries || [])].filter(Boolean).join(' · ') || tx('Hospital stay'),
        side: `${m(x.month)}${x.days != null ? ` · ${x.days} ${tx('days')}` : ''}${x.diagnoses?.length ? ` · ${x.diagnoses.join('; ')}` : ''}`,
      })),
    },
    { title: 'Outpatient diagnoses', items: view.outpatientDiagnoses.map((x) => ({ key: x.id, main: x.diagnosis, side: m(x.month) })) },
    { title: 'Scans', items: view.scans.map((x) => ({ key: x.id, main: x.scan, side: m(x.month) })) },
    { title: 'Past health checkups', items: view.healthCheckups.map((x) => ({ key: x.id, main: x.package, side: m(x.month) })) },
  ];
  const sex = view.patient.sex ? tx(view.patient.sex) : '';

  return (
    <section className="card ai-sees" id="ai-sees">
      <div className="card-head"><h2>{tx('What the AI sees')}</h2></div>
      <p className="muted">{tx("Only these details are sent. Never your name, UHID, phone number, address, visit numbers or doctors' names.")}</p>
      <dl className="ai-sees-facts">
        <div>
          <dt>{tx('Age and sex')}</dt>
          <dd>{[view.patient.age != null && `${view.patient.age} ${tx('years')}`, sex].filter(Boolean).join(', ') || '—'}</dd>
        </div>
        {view.currentlyAdmitted && (
          <div><dt>{tx('Currently admitted')}</dt><dd>✓</dd></div>
        )}
      </dl>
      <div className="ai-sees-groups">
        {groups.map((g) => (
          <details key={g.title} className="ai-sees-group">
            <summary>
              <span>{tx(g.title)}</span>
              <span className="chip">{g.items.length}</span>
              <Icon name="chevronDown" size={16} />
            </summary>
            {g.items.length ? (
              <ul className="plain">
                {g.items.map((i) => (
                  <li key={i.key}>
                    <span>{i.main}</span>
                    {i.side && <span className="muted small">{i.side}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">{tx('Nothing in this section yet.')}</p>
            )}
          </details>
        ))}
      </div>
    </section>
  );
}
