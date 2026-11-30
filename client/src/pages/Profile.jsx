import { useApi } from '../useApi.js';
import { useAuth } from '../auth.jsx';
import { PageHeader, Section, Field } from '../components/ui.jsx';
import { Icon } from '../components/icons.jsx';
import { Link } from 'react-router-dom';
import { Avatar } from '../components/Avatar.jsx';
import { useLang } from '../i18n.jsx';
import { ageFromDob, bloodGroupShort, clean, displayName, dobIsEstimate, fmtDate, maritalLabel, relationLabel, sexLabel } from '../format.js';

export default function Profile() {
  const q = useApi('/me/profile');
  const { logout } = useAuth();
  const { t } = useLang();
  return (
    <>
      <PageHeader title="My details" subtitle="As recorded at the hospital" />
      <Section q={q} isEmpty={(p) => !p} empty="Profile not found." emptyIcon="user">
        {(p) => {
          const age = ageFromDob(p.dob) ?? (Number(p.age) > 0 ? p.age : null);
          // Address lines, then area, town, state and pin; a part repeated in an earlier line is left out.
          const address = [p.address1, p.address2, p.address3, p.area, p.city, p.state && displayName(p.state), p.pinCode]
            .map(clean)
            .filter(Boolean)
            .filter((part, i, all) => !all.slice(0, i).some((x) => x.toLowerCase().includes(part.toLowerCase())))
            .join(', ');
          const relation = relationLabel(p.relation);
          const estimated = dobIsEstimate(p.dob, p.registeredOn);
          const nationality = clean(p.nationality);
          // Blood group: the registration field if filled in, else the latest final lab result.
          const labGroup = p.bloodGroupLab?.result || '';
          const bloodGroup = clean(p.bloodGroup) || bloodGroupShort(labGroup) || labGroup;
          return (
            <>
              <section className="card profile-head">
                <Avatar name={p.name} uhid={p.uhid} large />
                <div>
                  <h2>{[clean(p.salutation), displayName(p.name)].filter(Boolean).join('. ')}</h2>
                  <div className="profile-chips">
                    <span className="chip">UHID {p.uhid}</span>
                    {sexLabel(p.sex) !== '—' && <span className="chip chip-plain">{sexLabel(p.sex)}</span>}
                    {age != null && <span className="chip chip-plain">{age} years</span>}
                    {bloodGroup && <span className="chip chip-brand">Blood group {bloodGroup}</span>}
                  </div>
                </div>
              </section>
              <div className="grid-2">
                <section className="card">
                  <div className="card-head"><h2>{t('Personal')}</h2></div>
                  <dl className="fields">
                    <Field
                      label="Date of birth"
                      value={p.dob && fmtDate(p.dob) !== '—' && (
                        <>
                          {fmtDate(p.dob)}
                          {estimated && <span className="muted small block">Estimated from the age given at registration</span>}
                        </>
                      )}
                    />
                    <Field label="Gender" value={sexLabel(p.sex)} />
                    <Field
                      label="Blood group"
                      value={clean(p.bloodGroup) || (labGroup && (
                        <>
                          {labGroup}
                          <span className="muted small block">From your lab test on {fmtDate(p.bloodGroupLab.testedOn)}</span>
                        </>
                      ))}
                    />
                    {maritalLabel(p.maritalStatus) && <Field label="Marital status" value={maritalLabel(p.maritalStatus)} />}
                    {relation && <Field label={relation} value={displayName(clean(p.relationName))} />}
                    {nationality && <Field label="Nationality" value={displayName(nationality)} />}
                    <Field label="ABHA ID" value={clean(p.abhaId)} />
                    <Field label="Registered on" value={fmtDate(p.registeredOn)} />
                  </dl>
                </section>
                <section className="card">
                  <div className="card-head"><h2>{t('Contact')}</h2></div>
                  <dl className="fields">
                    <Field label="Mobile" value={clean(p.mobile)} />
                    <Field label="WhatsApp" value={clean(p.whatsApp)} />
                    <Field label="Email" value={clean(p.email)} />
                    <Field label="Address" value={address} />
                  </dl>
                </section>
              </div>
              <p className="hint hint-foot">
                <Icon name="info" size={16} />
                If any of these details are wrong, please ask the registration desk at the hospital to correct them.
              </p>
            </>
          );
        }}
      </Section>
      {/* On phones the side menu is hidden: these links live here instead. */}
      <div className="mobile-links">
        <Link to="/health-checkup" className="side-external">
          <Icon name="heart" />
          <span>Master health checkup</span>
          <Icon name="chevronRight" size={16} className="side-external-arrow" />
        </Link>
        <Link to="/feedback" className="side-external">
          <Icon name="message" />
          <span>Give feedback</span>
          <Icon name="chevronRight" size={16} className="side-external-arrow" />
        </Link>
      </div>
      <button type="button" className="btn btn-secondary signout-mobile" onClick={logout}>
        <Icon name="logout" size={18} />
        Sign out
      </button>
    </>
  );
}
