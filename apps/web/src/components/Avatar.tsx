import { useEffect, useState } from 'react';
import { initials } from '../lib/format';
import { apiAssetUrl } from '../lib/api';

export function Avatar({ firstName, lastName, photoUrl, size = 'md' }: { firstName: string; lastName?: string | null; photoUrl?: string | null; size?: 'sm' | 'md' | 'lg' }) {

  const resolvedPhoto = photoUrl?.startsWith('/') ? apiAssetUrl(photoUrl) : photoUrl;
  const [source, setSource] = useState(resolvedPhoto);
  useEffect(() => setSource(resolvedPhoto), [resolvedPhoto]);
  if (!source) return <span aria-hidden="true" className={`avatar avatar-${size}`}>{initials(firstName, lastName)}</span>;
  return <img className={`avatar avatar-${size}`} src={source} alt="" onError={() => setSource(null)} />;
}

