import {
  collection,
  doc,
  onSnapshot,
  writeBatch,
} from 'firebase/firestore';
import { db, WORKSPACE_ID } from './firebase.js';

const bucketWriteQueues = new Map();

const collectionNames = {
  users: 'members',
  attendance: 'attendance',
  dues: 'dues',
  laptops: 'laptops',
  expenses: 'expenses',
  equipment: 'equipment',
  officeEquipment: 'office-equipment',
  demands: 'demands',
  cashLedger: 'office-cash',
  offTime: 'off-time',
  leaves: 'leaves',
};

function normalizeAttendanceRecord(value) {
  const record = typeof value === 'string' ? { status: value } : { ...(value || {}) };
  const status = record.status === 'late' ? 'leave' : record.status === 'very late' ? 'present' : record.status;
  return { ...record, status };
}

function recordsFor(bucket, value) {
  if (bucket === 'attendance') {
    return Object.entries(value || {}).flatMap(([date, day]) => Object.entries(day || {})
      .filter(([, record]) => Boolean(record))
      .map(([userId, record]) => ({ id: `${date}__${userId}`, data: { date, userId, ...normalizeAttendanceRecord(record) } })));
  }

  if (bucket === 'laptops') {
    return Object.entries(value || {})
      .filter(([key, status]) => !key.endsWith(':updated') && (status === 'in' || status === 'out'))
      .map(([userId, status]) => ({
        id: userId,
        data: { userId, status, updatedAt: value[`${userId}:updated`] || '' },
      }));
  }

  return (Array.isArray(value) ? value : [])
    .filter((record) => record?.id)
    .map(({ id, ...data }) => ({ id: String(id), data }));
}

function valueFromRecords(bucket, records) {
  if (bucket === 'attendance') {
    return records.reduce((value, record) => {
      if (!record.date || !record.userId || !record.status) return value;
      value[record.date] ||= {};
      value[record.date][record.userId] = normalizeAttendanceRecord(record);
      return value;
    }, {});
  }

  if (bucket === 'laptops') {
    return records.reduce((value, record) => {
      if (!record.userId || !['in', 'out'].includes(record.status)) return value;
      value[record.userId] = record.status;
      if (record.updatedAt) value[`${record.userId}:updated`] = record.updatedAt;
      return value;
    }, {});
  }

  return records;
}

function bucketRef(bucket) {
  const name = collectionNames[bucket];
  if (!name) throw new Error(`Unknown workspace data collection: ${bucket}`);
  return collection(db, 'workspaces', WORKSPACE_ID, 'records', name, 'items');
}

export function subscribeToBucket(bucket, onData, onError) {
  return onSnapshot(bucketRef(bucket), { includeMetadataChanges: true }, (snapshot) => {
    const records = snapshot.docs.map((item) => ({ ...item.data(), id: item.id }));
    onData(records, snapshot.metadata);
  }, onError);
}

export function mergeLocalRecords(bucket, remoteRecords, localValue) {
  const merged = new Map(remoteRecords.map((record) => [record.id, record]));
  let hasLocalOnly = false;
  for (const record of recordsFor(bucket, localValue)) {
    if (!merged.has(record.id)) {
      merged.set(record.id, { ...record.data, id: record.id });
      hasLocalOnly = true;
    }
  }
  return { value: valueFromRecords(bucket, [...merged.values()]), hasLocalOnly };
}

async function commitBucketDiff(bucket, beforeValue, afterValue) {
  const before = new Map(recordsFor(bucket, beforeValue).map((record) => [record.id, record.data]));
  const after = new Map(recordsFor(bucket, afterValue).map((record) => [record.id, record.data]));
  const operations = [];

  for (const [id, data] of after) {
    if (JSON.stringify(before.get(id)) !== JSON.stringify(data)) operations.push({ type: 'set', id, data });
  }
  for (const id of before.keys()) {
    if (!after.has(id)) operations.push({ type: 'delete', id });
  }

  const ref = bucketRef(bucket);
  for (let start = 0; start < operations.length; start += 400) {
    const batch = writeBatch(db);
    for (const operation of operations.slice(start, start + 400)) {
      const recordRef = doc(ref, operation.id);
      if (operation.type === 'set') batch.set(recordRef, operation.data);
      else batch.delete(recordRef);
    }
    await batch.commit();
  }
}

export function writeBucketDiff(bucket, beforeValue, afterValue) {
  const previousWrite = bucketWriteQueues.get(bucket) || Promise.resolve();
  const queuedWrite = previousWrite
    .catch(() => {})
    .then(() => commitBucketDiff(bucket, beforeValue, afterValue));
  bucketWriteQueues.set(bucket, queuedWrite);
  return queuedWrite.finally(() => {
    if (bucketWriteQueues.get(bucket) === queuedWrite) bucketWriteQueues.delete(bucket);
  });
}

export function unpackBucket(bucket, records) {
  return valueFromRecords(bucket, records);
}
