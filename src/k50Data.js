import { collection, doc, onSnapshot, setDoc, deleteDoc } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { db } from './firebase.js';

export function useK50Data() {
  const [logs, setLogs] = useState([]);
  const [mappings, setMappings] = useState([]);
  const [lastSynced, setLastSynced] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const errors = new Set();
    const update = (name, failed) => {
      if (failed) errors.add(name);
      else errors.delete(name);
      setUnavailable(errors.size > 0);
    };
    const stopLogs = onSnapshot(collection(db, 'attendanceLogs'), (snapshot) => {
      setLogs(snapshot.docs.map((item) => ({ ...item.data(), id: item.id })));
      update('logs', false);
    }, () => { setLogs([]); update('logs', true); });
    const stopMappings = onSnapshot(collection(db, 'k50Mappings'), (snapshot) => {
      setMappings(snapshot.docs.map((item) => ({ ...item.data(), k50UserId: item.id })));
      update('mappings', false);
    }, () => { setMappings([]); update('mappings', true); });
    const stopStatus = onSnapshot(doc(db, 'k50Status', 'main'), (snapshot) => {
      setLastSynced(snapshot.exists() ? snapshot.data().lastSynced : null);
      update('status', false);
    }, () => { setLastSynced(null); update('status', true); });
    return () => { stopLogs(); stopMappings(); stopStatus(); };
  }, []);
  return { logs, mappings, lastSynced, unavailable };
}

export async function saveK50Mapping(k50UserId, memberId) {
  const ref = doc(db, 'k50Mappings', String(k50UserId));
  if (memberId) await setDoc(ref, { memberId });
  else await deleteDoc(ref);
}

export function formatK50Sync(value) {
  if (!value) return 'Not available';
  const date = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Not available';
  return date.toLocaleString('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' }) + ' PKT';
}
