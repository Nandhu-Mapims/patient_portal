import { useState } from 'react';
import { initials } from '../format.js';

// The patient's photo from the hospital record (taken at registration, mostly from the ABHA profile), over
// their initials. Patients without a photo get 204 from the server, the image fails to load and the
// initials stay. `uhid` is in the address so one patient's photo is never shown to the next on this device.
export function Avatar({ name, uhid, large = false }) {
  const [state, setState] = useState('loading'); // loading | shown | none
  return (
    <span className={`avatar${large ? ' avatar-lg' : ''}${state === 'shown' ? ' avatar-photo' : ''}`} aria-hidden="true">
      {state !== 'shown' && initials(name)}
      {state !== 'none' && uhid && (
        <img
          src={`/api/v1/me/photo?u=${encodeURIComponent(uhid)}`}
          alt=""
          decoding="async"
          onLoad={() => setState('shown')}
          onError={() => setState('none')}
          hidden={state !== 'shown'}
        />
      )}
    </span>
  );
}
