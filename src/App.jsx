import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, ArrowLeftRight, ArrowUpRight, Banknote, CalendarDays,
  Boxes, Check, CheckCheck, ChevronDown, CircleHelp, Clock3, CreditCard, ClipboardList,
  Coffee, Download, Laptop, LayoutDashboard, LogOut, Menu, MoreHorizontal, Pencil, Plus, Printer,
  Search, Settings2, ShieldCheck, UserRoundPlus, Users, Wallet, X,
} from 'lucide-react';
import * as XLSX from 'xlsx-js-style';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut as firebaseSignOut } from 'firebase/auth';
import companyLogo from './basegrid_logo_fun_banner.png';
import { auth, FIREBASE_LOGIN_EMAIL } from './firebase.js';
import { mergeLocalRecords, subscribeToBucket, unpackBucket, writeBucketDiff } from './firebaseStore.js';
import { mergeAttendance, recentPunchDays, toggleAttendanceMark } from './attendanceMerge.js';
import { ANNUAL_LEAVE_TOTAL, applyAnnualLeave, leaveAllowance, leaveBonus } from './annualLeave.js';
import { monthlySpend } from './monthlySpend.js';
import { hoursPeriod, summarizeHours, workedMinutes } from './hoursSummary.js';
import { formatK50Sync, saveK50Mapping, useK50Data } from './k50Data.js';

const LOGIN_USERNAME = import.meta.env.VITE_LOGIN_USERNAME || 'BaseGride';

const STORE = {
  users: 'daybook.users.v1',
  attendance: 'daybook.attendance.v1',
  dues: 'daybook.dues.v1',
  laptops: 'daybook.laptops.v1',
  expenses: 'preciseway.expenses.v1',
  equipment: 'preciseway.it-equipment.v1',
  officeEquipment: 'basegrid.office-equipment.v1',
  demands: 'preciseway.demands.v1',
  cashLedger: 'basegrid.office-cash.v1',
  offTime: 'basegrid.off-time.v1',
  leaves: 'basegrid.leaves.v1',
};

function readStore(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    if (!value) return fallback;
    const saved = JSON.parse(value);
    if (key === STORE.dues && Array.isArray(saved)) return saved.map(({ dueDate, ...due }) => ({ ...due, amountDate: due.amountDate || dueDate || due.createdAt || today() }));
    return saved;
  }
  catch { return fallback; }
}

function syncErrorMessage(error) {
  if (error?.code === 'permission-denied' || error?.code === 'unauthenticated') return 'Publish the Firestore rules to allow this signed-in account.';
  if (error?.code === 'unavailable') return 'Firebase is temporarily unreachable. Changes remain on this device until it reconnects.';
  return 'Firebase sync needs attention. Check Authentication, Firestore, and the published rules.';
}

function useFirebaseState(bucket, key, fallback) {
  const [value, setValue] = useState(() => readStore(key, fallback));
  const valueRef = useRef(value);
  const readyRef = useRef(false);
  const [syncState, setSyncState] = useState('connecting');
  const [syncError, setSyncError] = useState('');

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeToBucket(bucket, (records, metadata) => {
      if (!active) return;
      if (!readyRef.current && metadata.fromCache) return;

      const remote = unpackBucket(bucket, records);
      if (!readyRef.current) {
        const local = readStore(key, fallback);
        const merged = mergeLocalRecords(bucket, records, local);
        readyRef.current = true;
        valueRef.current = merged.value;
        setValue(merged.value);
        localStorage.setItem(key, JSON.stringify(merged.value));
        setSyncError('');
        setSyncState(merged.hasLocalOnly ? 'syncing' : 'synced');
        if (merged.hasLocalOnly) {
          writeBucketDiff(bucket, remote, merged.value)
            .then(() => { if (active) setSyncState('synced'); })
            .catch((error) => { if (active) { setSyncError(syncErrorMessage(error)); setSyncState('error'); } });
        }
        return;
      }

      valueRef.current = remote;
      setValue(remote);
      localStorage.setItem(key, JSON.stringify(remote));
      setSyncError('');
      setSyncState(metadata.hasPendingWrites ? 'syncing' : 'synced');
    }, (error) => {
      if (!active) return;
      setSyncError(syncErrorMessage(error));
      setSyncState('error');
    });

    return () => { active = false; unsubscribe(); };
  }, [bucket, key]);

  const updateValue = (updater) => {
    const previous = valueRef.current;
    const next = typeof updater === 'function' ? updater(previous) : updater;
    if (Object.is(previous, next)) return Promise.resolve(true);
    valueRef.current = next;
    setValue(next);
    localStorage.setItem(key, JSON.stringify(next));
    if (!readyRef.current) {
      setSyncState('connecting');
      return Promise.resolve(false);
    }
    setSyncState('syncing');
    return writeBucketDiff(bucket, previous, next)
      .then(() => true)
      .catch((error) => {
        if (valueRef.current === next) {
          valueRef.current = previous;
          setValue(previous);
          localStorage.setItem(key, JSON.stringify(previous));
        }
        setSyncError(syncErrorMessage(error)); setSyncState('error'); return false;
      });
  };

  return [value, updateValue, syncState, syncError];
}

const pad = (n) => String(n).padStart(2, '0');
const dateKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const today = () => dateKey(new Date());
const shortDate = (value, options = { month: 'short', day: 'numeric', year: 'numeric' }) =>
  value ? new Date(`${value}T12:00:00`).toLocaleDateString(undefined, options) : '—';
const monthLabel = (value) => new Date(`${value}-02T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const recordMonthOf = (value) => typeof value === 'string' ? value.slice(0, 7) : '';
const recordDateOf = (value) => typeof value === 'string' ? value.slice(0, 10) : '';
const defaultDateForMonth = (month) => month === today().slice(0, 7) ? today() : `${month}-01`;
const money = (amount) => new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR', maximumFractionDigits: 2 }).format(Number(amount) || 0);
const initials = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || '?';
const palette = ['lavender', 'peach', 'mint', 'blue', 'rose', 'yellow'];
const attendanceLabels = { present: 'P', absent: 'A', leave: 'LV', 'short leave': 'SL', wfh: 'WFH' };
const attendanceStatuses = ['present', 'leave', 'short leave', 'wfh', 'absent'];
const attendanceRecord = (value) => {
  const record = typeof value === 'string' ? { status: value } : { ...(value || {}) };
  delete record.arrivalTime;
  const status = record.status === 'late' ? 'leave' : record.status === 'very late' ? 'present' : record.status;
  return { ...record, status };
};
const attendanceStatus = (value) => attendanceRecord(value).status;
const attendanceStatusLabel = (value) => {
  const status = typeof value === 'string' ? value : value?.status;
  return status === 'wfh' ? 'WFH' : typeof status === 'string' && status ? status.split(' ').map((word) => word[0].toUpperCase() + word.slice(1)).join(' ') : 'Not marked';
};
const weekStartDate = (dateValue = today()) => {
  const date = new Date(`${dateValue}T12:00:00`);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return dateKey(date);
};
const dateOffset = (dateValue, days) => {
  const date = new Date(`${dateValue}T12:00:00`);
  date.setDate(date.getDate() + days);
  return dateKey(date);
};
const pakistanMonth = () => new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString().slice(0, 7);
const isMonthlyAttendanceLocked = (dateValue) => Boolean(dateValue) && dateValue.slice(0, 7) !== pakistanMonth();
const isPreviousWeekLocked = (dateValue) => Boolean(dateValue) && dateValue < weekStartDate();
const breakDetails = (record) => (record?.breaks || []).map((item) => {
  if (!item.end && record.openBreak) return `${item.start} – ${record.inProgress ? 'Break ongoing' : 'Missing end'}`;
  return `${item.start || '—'} – ${item.end || '—'}`;
}).join(', ');
const withLegacyArrival = (record, attendance) => ({ ...record, arrivalTime: record.arrivalTime ?? attendance[record.date]?.[record.userId]?.arrivalTime ?? '' });
const departureDisplay = (record) => record?.departureTime
  ? `${record.departureTime}${record.departureNextDay || record.departureTime < (record.arrivalTime || '00:00') ? ' (+1 day)' : ''}`
  : '';
const formatHours = (minutes) => `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
const equipmentCategories = ['Wires & cables', 'Laptop', 'LCD / Monitor', 'TV', 'Keyboard', 'Mouse', 'Mouse pad / mat', 'Laptop stand', 'Laptop bag', 'Mobile phone', 'Adapter / charger', 'Headset', 'Printer', 'Router', 'Other'];
const officeEquipmentCategories = ['Furniture', 'Chairs', 'Tables', 'Cups & mugs', 'Kitchen', 'Storage', 'Cleaning', 'Stationery', 'Other'];

function downloadWorkbook(filename, sheets) {
  const workbook = XLSX.utils.book_new();
  const color = { green: '385C47', deep: '274735', pale: 'EDF4ED', stripe: 'F7F9F6', border: 'E2E8E0', ink: '344238', white: 'FFFFFF' };
  const headerStyle = { font: { name: 'Aptos', bold: true, color: { rgb: color.white }, sz: 11 }, fill: { patternType: 'solid', fgColor: { rgb: color.green } }, alignment: { vertical: 'center', wrapText: true }, border: { bottom: { style: 'medium', color: { rgb: color.deep } } } };
  const bodyStyle = (banded) => ({ font: { name: 'Aptos', color: { rgb: color.ink }, sz: 10 }, fill: { patternType: 'solid', fgColor: { rgb: banded ? color.stripe : color.white } }, alignment: { vertical: 'center' }, border: { bottom: { style: 'hair', color: { rgb: color.border } } } });
  for (const { name, rows } of sheets) {
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    const width = Math.max(...rows.map((row) => row.length), 1);
    sheet['!cols'] = Array.from({ length: width }, (_, column) => ({ wch: Math.min(36, Math.max(13, ...rows.map((row) => String(row[column] ?? '').length + 2))) }));
    sheet['!rows'] = [{ hpt: name === 'Summary' ? 30 : 27 }];
    const currencyColumns = (rows[0] || []).flatMap((label, column) => typeof label === 'string' && /amount|total/i.test(label) ? [column] : []);
    for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
      const row = rows[rowIndex];
      const columns = name === 'Summary' && typeof row[0] === 'string' && /\(PKR\)/i.test(row[0]) ? [1] : currencyColumns;
      const sectionRow = name === 'Summary' && typeof row[0] === 'string' && (row[1] === '' || row[1] == null);
      for (let column = 0; column < width; column += 1) {
        const cell = sheet[XLSX.utils.encode_cell({ r: rowIndex, c: column })];
        if (cell) cell.s = name === 'Summary' && sectionRow
          ? { font: { name: 'Aptos', bold: true, color: { rgb: color.deep }, sz: 10 }, fill: { patternType: 'solid', fgColor: { rgb: color.pale } }, alignment: { vertical: 'center' } }
          : bodyStyle(rowIndex % 2 === 0);
      }
      if (sectionRow) sheet['!rows'][rowIndex] = { hpt: 22 };
      for (const column of columns) {
        const cell = sheet[XLSX.utils.encode_cell({ r: rowIndex, c: column })];
        if (cell && typeof cell.v === 'number') cell.z = '"Rs "#,##0.00';
      }
    }
    if (name === 'Summary') {
      for (let column = 0; column < width; column += 1) {
        const cell = sheet[XLSX.utils.encode_cell({ r: 0, c: column })];
        if (cell) cell.s = { font: { name: 'Aptos Display', bold: true, color: { rgb: color.white }, sz: 15 }, fill: { patternType: 'solid', fgColor: { rgb: color.deep } }, alignment: { vertical: 'center' } };
      }
      sheet['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: width - 1 } }];
      sheet['!cols'][0] = { wch: 40 };
      if (width > 1) sheet['!cols'][1] = { wch: 26 };
    } else {
      for (let column = 0; column < width; column += 1) {
        const cell = sheet[XLSX.utils.encode_cell({ r: 0, c: column })];
        if (cell) cell.s = headerStyle;
      }
    }
    if (rows.length > 1 && name !== 'Summary') sheet['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: width - 1 } }) };
    XLSX.utils.book_append_sheet(workbook, sheet, name);
  }
  XLSX.writeFile(workbook, filename, { bookType: 'xlsx', cellStyles: true });
}

function Avatar({ name, index = 0, small = false }) {
  return <span className={`avatar avatar-${palette[index % palette.length]} ${small ? 'avatar-small' : ''}`}>{initials(name)}</span>;
}

function StatCard({ label, value, note, icon: Icon, tone = 'green', action }) {
  return <article className="stat-card">
    <div className="stat-top"><span className={`stat-icon tone-${tone}`}><Icon size={18} strokeWidth={1.8} /></span>{action && <span className="stat-action">{action}</span>}</div>
    <div className="stat-value">{value}</div><div className="stat-label">{label}</div>
    <div className="stat-note">{note}</div>
  </article>;
}

function MonthNavigator({ month, onChange }) {
  return <div className="record-month-picker" aria-label="Choose records month">
    <button className="mini-icon-button" type="button" aria-label="Previous month" onClick={() => onChange(moveMonth(month, -1))}><ArrowLeft size={15} /></button>
    <label className="month-picker"><CalendarDays size={15} /><input type="month" aria-label="Records month" value={month} onChange={(event) => event.target.value && onChange(event.target.value)} /></label>
    <button className="mini-icon-button" type="button" aria-label="Next month" onClick={() => onChange(moveMonth(month, 1))}><ArrowRight size={15} /></button>
  </div>;
}

function EmptyState({ icon: Icon, title, description, action }) {
  return <div className="empty-state"><span className="empty-icon"><Icon size={23} /></span><h3>{title}</h3><p>{description}</p>{action}</div>;
}

function UserModal({ user, onClose, onSave }) {
  const [name, setName] = useState(user?.name || '');
  const [contact, setContact] = useState(user?.contact || '');
  const [role, setRole] = useState(user?.role || 'Team member');
  const submit = (event) => {
    event.preventDefault();
    if (!name.trim()) return;
    onSave({ ...(user || {}), id: user?.id || crypto.randomUUID(), name: name.trim(), contact: contact.trim(), role, createdAt: user?.createdAt || today() });
  };
  return <Modal title={user ? 'Edit member details' : 'Add a team member'} subtitle={user ? 'Update this member’s profile.' : 'Create a profile to start tracking attendance and dues.'} onClose={onClose}>
    <form onSubmit={submit} className="form-stack">
      <label className="field"><span>Full name <b>*</b></span><input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Alex Morgan" required /></label>
      <div className="form-grid"><label className="field"><span>Contact <small>Optional</small></span><input value={contact} onChange={(e) => setContact(e.target.value)} placeholder="Phone or email" /></label>
        <label className="field"><span>Role</span><select value={role} onChange={(e) => setRole(e.target.value)}><option>Team member</option><option>Team Lead (Tekla)</option><option>PM Estimator Team</option><option>Tekla Team</option><option>IT Team</option><option>Office Boy</option><option>Team Lead (Estimation)</option><option>Team Lead (IT)</option><option>Manager</option><option>Administrator</option><option>Other</option></select></label></div>
      <div className="modal-actions"><button className="button button-quiet" type="button" onClick={onClose}>Cancel</button><button className="button button-primary" type="submit">{user ? <><Check size={16} /> Save changes</> : <><Plus size={16} /> Add member</>}</button></div>
    </form>
  </Modal>;
}

function DueModal({ users, due, initialDate = today(), onClose, onSave }) {
  const selectableUsers = users.filter((user) => user.active !== false || user.id === due?.userId);
  const [userId, setUserId] = useState(due?.userId ?? selectableUsers[0]?.id ?? '');
  const [amount, setAmount] = useState(due?.amount ?? '');
  const [description, setDescription] = useState(due?.description || '');
  const [amountDate, setAmountDate] = useState(due?.amountDate || due?.dueDate || due?.createdAt || initialDate);
  const submit = (event) => {
    event.preventDefault();
    if (!userId || Number(amount) <= 0) return;
    onSave({ ...(due || {}), id: due?.id || crypto.randomUUID(), userId, amount: Number(amount), description: description.trim() || 'Outstanding balance', amountDate, status: due?.status || 'unpaid', createdAt: due?.createdAt || today() });
  };
  return <Modal title={due ? 'Edit due record' : 'Record a due'} subtitle={due ? 'Amend the member, amount, description, or date.' : 'Add an amount owed by a team member.'} onClose={onClose}>
    <form onSubmit={submit} className="form-stack">
      <label className="field"><span>Team member <b>*</b></span><select value={userId} onChange={(e) => setUserId(e.target.value)} required>{selectableUsers.map((u) => <option key={u.id} value={u.id}>{u.name}{u.active === false ? ' (removed)' : ''}</option>)}</select></label>
      <div className="form-grid"><label className="field"><span>Amount (PKR) <b>*</b></span><div className="input-prefix"><span>Rs</span><input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" required /></div></label>
        <label className="field"><span>Amount date</span><input type="date" value={amountDate} onChange={(e) => setAmountDate(e.target.value)} /></label></div>
      <label className="field"><span>Description <small>Optional</small></span><input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Equipment deposit" /></label>
      <div className="modal-actions"><button className="button button-quiet" type="button" onClick={onClose}>Cancel</button><button className="button button-primary" type="submit">{due ? <><Check size={16} /> Save changes</> : <><Plus size={16} /> Save due</>}</button></div>
    </form>
  </Modal>;
}

function ExpenseModal({ expense, initialDate = today(), onClose, onSave }) {
  const [details, setDetails] = useState(expense?.details || '');
  const [category, setCategory] = useState(expense?.category || 'Other');
  const [amount, setAmount] = useState(expense?.amount ?? '');
  const [amountDate, setAmountDate] = useState(expense?.amountDate || expense?.createdAt || initialDate);
  const submit = (event) => {
    event.preventDefault();
    if (!details.trim() || Number(amount) <= 0) return;
    onSave({ ...(expense || {}), id: expense?.id || crypto.randomUUID(), details: details.trim(), category, amount: Number(amount), amountDate, createdAt: expense?.createdAt || today() });
  };
  return <Modal title={expense ? 'Edit bill or expense' : 'Add a bill or expense'} subtitle={expense ? 'Amend the details, category, amount, or date.' : 'Record a company bill or other expense.'} onClose={onClose}>
    <form onSubmit={submit} className="form-stack">
      <label className="field"><span>Details <b>*</b></span><input autoFocus value={details} onChange={(e) => setDetails(e.target.value)} placeholder="e.g. Workshop electricity bill" required /></label>
      <div className="form-grid"><label className="field"><span>Category</span><select value={category} onChange={(e) => setCategory(e.target.value)}><option>Utilities</option><option>Supplies</option><option>Travel</option><option>Rent</option><option>Maintenance</option><option>Other</option></select></label><label className="field"><span>Amount date</span><input type="date" value={amountDate} onChange={(e) => setAmountDate(e.target.value)} /></label></div>
      <label className="field"><span>Amount (PKR) <b>*</b></span><div className="input-prefix"><span>Rs</span><input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" required /></div></label>
      <div className="modal-actions"><button className="button button-quiet" type="button" onClick={onClose}>Cancel</button><button className="button button-primary" type="submit">{expense ? <><Check size={16} /> Save changes</> : <><Plus size={16} /> Save expense</>}</button></div>
    </form>
  </Modal>;
}

function EquipmentModal({ item, office = false, onClose, onSave }) {
  const itemType = office ? 'office equipment' : 'IT equipment';
  const categories = office ? officeEquipmentCategories : equipmentCategories;
  const [name, setName] = useState(item?.name || '');
  const [category, setCategory] = useState(item?.category || (office ? 'Furniture' : 'Laptop'));
  const [details, setDetails] = useState(item?.details || '');
  const [quantity, setQuantity] = useState(item?.quantity ?? 1);
  const [status, setStatus] = useState(item?.status || 'available');
  const [assignedTo, setAssignedTo] = useState(item?.assignedTo || '');
  const [serial, setSerial] = useState(item?.serial || '');
  const [notes, setNotes] = useState(item?.notes || '');
  const submit = (event) => {
    event.preventDefault();
    if (!name.trim() || Number(quantity) < 1) return;
    onSave({ ...(item || {}), id: item?.id || crypto.randomUUID(), name: name.trim(), category: category.trim() || 'Other', details: details.trim(), quantity: Math.floor(Number(quantity)), status, assignedTo: status === 'in-use' ? assignedTo.trim() : '', serial: serial.trim(), notes: notes.trim(), createdAt: item?.createdAt || today(), updatedAt: today() });
  };
  return <Modal title={`${item ? 'Edit' : 'Add'} ${itemType}`} subtitle={item ? 'Update item details, quantity, or current use.' : office ? 'Record furniture, kitchen items, and other office supplies.' : 'Record any company IT item, from a cable to a laptop.'} onClose={onClose}>
    <form onSubmit={submit} className="form-stack equipment-form">
      <label className="field"><span>Item name <b>*</b></span><input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={office ? 'e.g. Office chair, meeting table, or mug' : 'e.g. USB-C cable or Dell Latitude 5440'} required /></label>
      <div className="form-grid"><label className="field"><span>Category</span><input list={`equipment-categories-${office ? 'office' : 'it'}`} value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Choose or type a category" /><datalist id={`equipment-categories-${office ? 'office' : 'it'}`}>{categories.map((value) => <option key={value} value={value} />)}</datalist></label><label className="field"><span>Quantity <b>*</b></span><input type="number" min="1" step="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} required /></label></div>
      <label className="field"><span>Details / model</span><input value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Brand, model, size, color, or other details" /></label>
      <div className="form-grid"><label className="field"><span>Status</span><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="available">Available</option><option value="in-use">In use</option></select></label><label className="field"><span>{status === 'in-use' ? (office ? 'Location / assigned to' : 'Assigned to') : (office ? 'Asset tag' : 'Serial / asset tag')} <small>Optional</small></span><input value={status === 'in-use' ? assignedTo : serial} onChange={(e) => status === 'in-use' ? setAssignedTo(e.target.value) : setSerial(e.target.value)} placeholder={status === 'in-use' ? (office ? 'Office area or department' : 'Person or department') : 'Serial number / asset tag'} /></label></div>
      {status === 'in-use' && <label className="field"><span>{office ? 'Asset tag' : 'Serial / asset tag'} <small>Optional</small></span><input value={serial} onChange={(e) => setSerial(e.target.value)} placeholder="Serial number or inventory tag" /></label>}
      <label className="field"><span>Notes <small>Optional</small></span><input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Condition, location, or anything else to remember" /></label>
      <div className="modal-actions"><button className="button button-quiet" type="button" onClick={onClose}>Cancel</button><button className="button button-primary" type="submit">{item ? <><Check size={16} /> Save changes</> : <><Plus size={16} /> Add {itemType}</>}</button></div>
    </form>
  </Modal>;
}

function DemandModal({ demand, users, initialDate = today(), onClose, onSave }) {
  const selectableUsers = users.filter((user) => user.active !== false || user.id === demand?.userId);
  const [userId, setUserId] = useState(demand?.userId || selectableUsers[0]?.id || '');
  const [title, setTitle] = useState(demand?.title || '');
  const [details, setDetails] = useState(demand?.details || '');
  const [quantity, setQuantity] = useState(demand?.quantity ?? 1);
  const [requestedAt, setRequestedAt] = useState(demand?.requestedAt || demand?.createdAt || initialDate);
  const submit = (event) => {
    event.preventDefault();
    if (!userId || !title.trim() || Number(quantity) < 1) return;
    onSave({
      ...(demand || {}),
      id: demand?.id || crypto.randomUUID(),
      userId,
      title: title.trim(),
      details: details.trim(),
      quantity: Math.floor(Number(quantity)),
      requestedAt,
      approvalStatus: demand?.approvalStatus || 'not-approved',
      fulfillmentStatus: demand?.fulfillmentStatus || 'not-given',
      createdAt: demand?.createdAt || today(),
      updatedAt: today(),
    });
  };
  return <Modal title={demand ? 'Edit demand request' : 'Add a demand request'} subtitle={demand ? 'Amend the requester, item, quantity, details, or date.' : 'Record something a team member needs.'} onClose={onClose}>
    <form onSubmit={submit} className="form-stack">
      <label className="field"><span>Requested by <b>*</b></span><select value={userId} onChange={(event) => setUserId(event.target.value)} required>{selectableUsers.map((user) => <option key={user.id} value={user.id}>{user.name}{user.active === false ? ' (removed)' : ''}</option>)}</select></label>
      <label className="field"><span>Demand / item needed <b>*</b></span><input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Laptop charger or transport allowance" required /></label>
      <div className="form-grid"><label className="field"><span>Quantity</span><input type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} required /></label><label className="field"><span>Request date</span><input type="date" value={requestedAt} onChange={(event) => setRequestedAt(event.target.value)} required /></label></div>
      <label className="field"><span>Details / reason <small>Optional</small></span><input value={details} onChange={(event) => setDetails(event.target.value)} placeholder="Add any useful details" /></label>
      <div className="modal-actions"><button className="button button-quiet" type="button" onClick={onClose}>Cancel</button><button className="button button-primary" type="submit">{demand ? <><Check size={16} /> Save changes</> : <><Plus size={16} /> Add demand</>}</button></div>
    </form>
  </Modal>;
}

function CashEntryModal({ initialType = 'addition', initialDate = today(), selectedMonth, openingExists, onClose, onSave }) {
  const [type, setType] = useState(initialType);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(initialDate);
  const submit = (event) => {
    event.preventDefault();
    if (Number(amount) <= 0 || !reason.trim() || (type === 'opening' && openingExists)) return;
    onSave({ id: crypto.randomUUID(), type, amount: Number(amount), reason: reason.trim(), date, createdAt: new Date().toISOString() });
  };
  return <Modal title={type === 'opening' ? 'Set opening cash balance' : 'Add office cash record'} subtitle={type === 'opening' ? 'Enter the amount currently held before tracking later transactions.' : 'Record money received or spent and why it changed.'} onClose={onClose}>
    <form onSubmit={submit} className="form-stack">
      <label className="field"><span>Transaction type</span><select value={type} onChange={(event) => setType(event.target.value)}><option value="addition">Addition · cash received</option><option value="deduction">Deduction · cash spent</option>{!openingExists && <option value="opening">Opening balance</option>}</select></label>
      <div className="form-grid"><label className="field"><span>Amount (PKR) <b>*</b></span><div className="input-prefix"><span>Rs</span><input type="number" min="0.01" step="0.01" autoFocus value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" required /></div></label><label className="field"><span>Date</span><input type="date" min={selectedMonth ? selectedMonth + '-01' : undefined} max={selectedMonth ? selectedMonth + '-' + String(new Date(Number(selectedMonth.slice(0, 4)), Number(selectedMonth.slice(5, 7)), 0).getDate()).padStart(2, '0') : undefined} value={date} onChange={(event) => setDate(event.target.value)} required /></label></div>
      <label className="field"><span>Reason / details <b>*</b></span><input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="e.g. Cash given for workshop supplies" required /></label>
      <div className="modal-actions"><button className="button button-quiet" type="button" onClick={onClose}>Cancel</button><button className="button button-primary" type="submit"><Plus size={15} /> Save cash record</button></div>
    </form>
  </Modal>;
}

function LeaveModal({ leave, users, initialDate = today(), onClose, onSave }) {
  const selectableUsers = users.filter((user) => user.active !== false || user.id === leave?.userId);
  const [userId, setUserId] = useState(leave?.userId || selectableUsers[0]?.id || '');
  const [startDate, setStartDate] = useState(leave?.startDate || initialDate);
  const [endDate, setEndDate] = useState(leave?.endDate || leave?.startDate || initialDate);
  const [reason, setReason] = useState(leave?.reason || '');
  const [type, setType] = useState(leave ? leave.type || '' : 'casual');
  const submit = (event) => {
    event.preventDefault();
    if (!userId || !reason.trim() || endDate < startDate) return;
    onSave({ ...(leave || {}), id: leave?.id || crypto.randomUUID(), userId, startDate, endDate, type, reason: reason.trim(), approvals: leave?.approvals || { teamLead: false, itLead: false, ceo: false }, createdAt: leave?.createdAt || today(), updatedAt: today() });
  };
  return <Modal title={leave ? 'Edit leave request' : 'Add a leave request'} subtitle="Record the leave dates, reason, and approval progress." onClose={onClose}>
    <form onSubmit={submit} className="form-stack">
      <label className="field"><span>Team member <b>*</b></span><select value={userId} onChange={(event) => setUserId(event.target.value)} required>{selectableUsers.map((user) => <option key={user.id} value={user.id}>{user.name}{user.active === false ? ' (removed)' : ''}</option>)}</select></label>
      <div className="form-grid"><label className="field"><span>Leave from <b>*</b></span><input type="date" value={startDate} onChange={(event) => { setStartDate(event.target.value); if (endDate < event.target.value) setEndDate(event.target.value); }} required /></label><label className="field"><span>Leave through <b>*</b></span><input type="date" min={startDate} value={endDate} onChange={(event) => setEndDate(event.target.value)} required /></label></div>
      <label className="field"><span>Leave type</span><select value={type} onChange={(event) => setType(event.target.value)}><option value="casual">Casual</option><option value="sick">Sick</option>{!type && <option value="">Unspecified</option>}</select></label>
      <label className="field"><span>Reason for leave <b>*</b></span><textarea rows="3" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Enter the reason for this leave request" required /></label>
      <div className="modal-actions"><button className="button button-quiet" type="button" onClick={onClose}>Cancel</button><button className="button button-primary" type="submit">{leave ? <><Check size={16} /> Save changes</> : <><Plus size={16} /> Add leave request</>}</button></div>
    </form>
  </Modal>;
}

function LeaveAdjustmentModal({ member, year, onClose, onSave }) {
  const [days, setDays] = useState(String(leaveBonus(member, year)));
  const [reason, setReason] = useState(member.leaveBonuses?.[year]?.reason || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const valid = days !== '' && Number.isSafeInteger(Number(days)) && Number(days) >= 0 && Number.isSafeInteger(ANNUAL_LEAVE_TOTAL + Number(days));
  const submit = async (event) => {
    event.preventDefault();
    if (!valid || saving) return;
    setSaving(true);
    setError('');
    const saved = await onSave({ days: Number(days), reason: reason.trim() });
    if (!saved) { setError('Could not save the adjustment. Please try again.'); setSaving(false); }
  };
  return <Modal title={`${member.name} · leave adjustment`} subtitle={`Annual allowance for ${year}`} onClose={onClose}>
    <form className="form-stack" onSubmit={submit}>
      <p className="form-hint">Base allowance is {ANNUAL_LEAVE_TOTAL} days. Add reward days for this member and year after reviewing their extra hours.</p>
      <label className="field"><span>Reward days</span><input type="number" min="0" step="1" value={days} onChange={(event) => setDays(event.target.value)} required /></label>
      <label className="field"><span>Reason (optional)</span><textarea rows="3" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="e.g. Weekend overtime" /></label>
      <p className="form-hint">New annual allowance {valid ? ANNUAL_LEAVE_TOTAL + Number(days) : '—'} days. Changing it recalculates leave balances and derived leave/absent status for this year.</p>
      <div className="modal-actions"><button className="button button-quiet" type="button" onClick={onClose} disabled={saving}>Cancel</button><button className="button button-primary" type="submit" disabled={!valid || saving}><Check size={15} /> {saving ? 'Saving…' : 'Save adjustment'}</button></div>
      {error && <p className="k50-review" role="alert">{error}</p>}
    </form>
  </Modal>;
}

function OffTimeModal({ user, date, record, locked, onClose, onSave }) {
  const [arrivalTime, setArrivalTime] = useState(record?.arrivalTime || '');
  const [departureTime, setDepartureTime] = useState(record?.departureTime || '');
  const [breaks, setBreaks] = useState(record?.breaks || []);
  const [saving, setSaving] = useState(false);
  const updateBreak = (index, field, value) => setBreaks((current) => current.map((item, i) => i === index ? { ...item, [field]: value } : item));
  const submit = async (event) => {
    event.preventDefault();
    if (locked || saving || (!arrivalTime && !departureTime && !breaks.length)) return;
    if (breaks.some((item) => !item.start || !item.end || item.end < item.start)) { window.alert('Enter a valid start and end time for every break.'); return; }
    setSaving(true);
    await onSave({ id: `${date}__${user.id}`, date, userId: user.id, arrivalTime, departureTime,
      departureNextDay: Boolean(arrivalTime && departureTime && departureTime < arrivalTime), breaks, updatedAt: new Date().toISOString() });
    setSaving(false);
  };
  return <Modal title={`${user.name} · arrival, departure & breaks`} subtitle={shortDate(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })} onClose={onClose}>
    <form onSubmit={submit} className="form-stack"><div className="form-grid"><label className="field"><span>Arrival time</span><input type="time" value={arrivalTime} onChange={(event) => setArrivalTime(event.target.value)} disabled={locked} /></label><label className="field"><span>Departure time</span><input type="time" value={departureTime} onChange={(event) => setDepartureTime(event.target.value)} disabled={locked} /></label></div>
      <div className="break-editor-heading"><b>Breaks</b><button className="button button-quiet button-small" type="button" disabled={locked} onClick={() => setBreaks((current) => [...current, { start: '', end: '' }])}><Plus size={13} /> Add break</button></div>
      {breaks.map((item, index) => <div className="form-grid break-editor-row" key={index}><label className="field"><span>Start</span><input type="time" value={item.start || ''} onChange={(event) => updateBreak(index, 'start', event.target.value)} required disabled={locked} /></label><label className="field"><span>End</span><input type="time" value={item.end || ''} onChange={(event) => updateBreak(index, 'end', event.target.value)} required disabled={locked} /></label><button className="row-menu" type="button" aria-label="Remove break" disabled={locked} onClick={() => setBreaks((current) => current.filter((_, i) => i !== index))}><X size={15} /></button></div>)}
      {!breaks.length && <p className="form-hint">No breaks added. Add one to record its start and end time.</p>}
      {locked && <div className="settings-footnote attendance-lock-note"><ShieldCheck size={15} /><span>This month is closed. Arrival, departure, and break records are read only.</span></div>}
      <div className="modal-actions"><button className="button button-quiet" type="button" onClick={onClose} disabled={saving}>Close</button>{!locked && <button className="button button-primary" type="submit" disabled={saving}><Check size={15} /> {saving ? 'Saving…' : 'Save timings'}</button>}</div>
    </form>
  </Modal>;
}

function Modal({ title, subtitle, onClose, children }) {
  useEffect(() => {
    const closeOnEscape = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);
  return <div className="modal-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
    <div className="modal-heading"><div><h2 id="modal-title">{title}</h2><p>{subtitle}</p></div><button className="icon-button" aria-label="Close" onClick={onClose}><X size={18} /></button></div>{children}
  </section></div>;
}

function SignIn() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    if (username.trim() !== LOGIN_USERNAME) {
      setError('Username or password is incorrect.');
      return;
    }
    setIsSubmitting(true);
    try {
      await signInWithEmailAndPassword(auth, FIREBASE_LOGIN_EMAIL, password);
    } catch (authError) {
      const code = authError?.code || 'auth/unknown';
      if (code === 'auth/operation-not-allowed') {
        setError('Enable Email/Password in Firebase Authentication and create the BaseGrid login account first.');
      } else if (code === 'auth/unauthorized-domain') {
        setError('Add management-seven-orpin.vercel.app in Firebase Authentication → Settings → Authorized domains.');
      } else if (['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(code)) {
        setError('Firebase rejected this login. Check that the Firebase user email is basegride@management-cc447.firebaseapp.com and use the password set for that user.');
      } else if (code === 'auth/too-many-requests') {
        setError('Firebase temporarily blocked sign-in attempts. Wait a few minutes, then try again.');
      } else if (code === 'auth/network-request-failed') {
        setError('Firebase could not be reached. Check your internet connection and try again.');
      } else {
        setError(`Firebase sign-in failed (${code}). Check the Firebase Authentication setup.`);
      }
    } finally {
      setIsSubmitting(false);
    }
  };
  return <main className="signin-page">
    <section className="signin-card">
      <div className="signin-brand"><img src={companyLogo} alt="BaseGrid logo" /><div className="signin-brand-copy"><span>TEAM MANAGEMENT</span><b>BaseGrid</b><small>Team management workspace</small></div></div>
      <div className="signin-form-side"><div className="signin-heading"><span className="section-kicker">COMPANY WORKSPACE</span><h1>Welcome back</h1><p>Sign in to continue to your team dashboard.</p></div><form className="form-stack signin-form" onSubmit={submit}><label className="field"><span>Username</span><input autoComplete="username" autoFocus value={username} onChange={(event) => { setUsername(event.target.value); setError(''); }} placeholder="Enter your username" required /></label><label className="field"><span>Password</span><input type="password" autoComplete="current-password" value={password} onChange={(event) => { setPassword(event.target.value); setError(''); }} placeholder="Enter your password" required /></label>{error && <p className="signin-error" role="alert">{error}</p>}<button className="button button-primary signin-submit" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Signing in…' : 'Sign in'} <ArrowRight size={16} /></button></form><div className="signin-local-note"><ShieldCheck size={15} /><span>Records sync across signed-in devices.</span></div></div>
    </section>
    <footer className="signin-footer">BaseGrid <i /> Secure team access</footer>
  </main>;
}

function App() {
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  useEffect(() => onAuthStateChanged(auth, (nextUser) => {
    setUser(nextUser?.email?.toLowerCase() === FIREBASE_LOGIN_EMAIL ? nextUser : null);
    setAuthReady(true);
  }), []);
  if (!authReady) return <main className="signin-page"><section className="signin-loading">Connecting to BaseGrid workspace…</section></main>;
  return user ? <TeamManager onSignOut={() => firebaseSignOut(auth)} /> : <SignIn />;
}

function TeamManager({ onSignOut }) {
  const { logs: k50Logs, mappings: k50Mappings, lastSynced: k50LastSynced, unavailable: k50Unavailable } = useK50Data();
  const [users, setUsers, usersSync, usersError] = useFirebaseState('users', STORE.users, []);
  const [attendance, setAttendance, attendanceSync, attendanceError] = useFirebaseState('attendance', STORE.attendance, {});
  const [dues, setDues, duesSync, duesError] = useFirebaseState('dues', STORE.dues, []);
  const [laptops, setLaptops, laptopsSync, laptopsError] = useFirebaseState('laptops', STORE.laptops, {});
  const [expenses, setExpenses, expensesSync, expensesError] = useFirebaseState('expenses', STORE.expenses, []);
  const [equipment, setEquipment, equipmentSync, equipmentError] = useFirebaseState('equipment', STORE.equipment, []);
  const [officeEquipment, setOfficeEquipment, officeEquipmentSync, officeEquipmentError] = useFirebaseState('officeEquipment', STORE.officeEquipment, []);
  const [demands, setDemands, demandsSync, demandsError] = useFirebaseState('demands', STORE.demands, []);
  const [cashEntries, setCashEntries, cashSync, cashError] = useFirebaseState('cashLedger', STORE.cashLedger, []);
  const [offTimes, setOffTimes, offTimeSync, offTimeError] = useFirebaseState('offTime', STORE.offTime, []);
  const [k50Clock, setK50Clock] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setK50Clock(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  const k50Today = new Date(k50Clock + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const deviceView = useMemo(() => mergeAttendance({
    logs: k50Unavailable ? [] : k50Logs,
    mappings: k50Unavailable ? [] : k50Mappings,
    attendance, offTimes, isDayClosed: (date) => date < k50Today,
  }), [k50Logs, k50Mappings, k50Unavailable, attendance, offTimes, k50Today]);
  const k50Ids = useMemo(() => [...new Set([...k50Logs.map((log) => String(log.k50UserId ?? '')), ...k50Mappings.map((mapping) => String(mapping.k50UserId ?? ''))])]
    .filter((id) => id && !id.includes('/')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [k50Logs, k50Mappings]);
  const [leaves, setLeaves, leavesSync, leavesError] = useFirebaseState('leaves', STORE.leaves, []);
  const [activeTab, setActiveTab] = useState('overview');
  const [selectedDate, setSelectedDate] = useState(k50Today);
  const [recordsMonth, setRecordsMonth] = useState(today().slice(0, 7));
  const [spendMonth, setSpendMonth] = useState(today().slice(0, 7));
  const [cashContextMonth, setCashContextMonth] = useState(null);
  const [offTimeDate, setOffTimeDate] = useState(k50Today);
  const [hoursMode, setHoursMode] = useState('week');
  const [hoursMember, setHoursMember] = useState('all');
  const [modal, setModal] = useState(null);
  const [editingUser, setEditingUser] = useState(null);
  const [editingDue, setEditingDue] = useState(null);
  const [editingExpense, setEditingExpense] = useState(null);
  const [editingEquipment, setEditingEquipment] = useState(null);
  const [editingOfficeEquipment, setEditingOfficeEquipment] = useState(null);
  const [editingDemand, setEditingDemand] = useState(null);
  const [editingOffTime, setEditingOffTime] = useState(null);
  const [editingLeave, setEditingLeave] = useState(null);
  const [leaveAdjustment, setLeaveAdjustment] = useState(null);
  const [printMode, setPrintMode] = useState(false);
  const [duesInvoicePrint, setDuesInvoicePrint] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [equipmentStatusFilter, setEquipmentStatusFilter] = useState('all');
  const [officeEquipmentStatusFilter, setOfficeEquipmentStatusFilter] = useState('all');
  const [duesMemberFilter, setDuesMemberFilter] = useState('all');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [exportRangeType, setExportRangeType] = useState('overall');
  const [exportMonth, setExportMonth] = useState(today().slice(0, 7));
  const [exportWeekDate, setExportWeekDate] = useState(today());
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!mobileMenuOpen) return undefined;
    const closeOnEscape = (event) => { if (event.key === 'Escape') setMobileMenuOpen(false); };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [mobileMenuOpen]);
  const activeUsers = useMemo(() => users.filter((user) => user.active !== false), [users]);
  const selectedMonth = selectedDate.slice(0, 7);
  const leaveView = useMemo(() => applyAnnualLeave(deviceView.attendance, leaves, [
    k50Today.slice(0, 4), selectedDate.slice(0, 4), offTimeDate.slice(0, 4), recordsMonth.slice(0, 4),
  ], { members: users, today: k50Unavailable ? undefined : k50Today }), [deviceView, leaves, users, k50Unavailable, k50Today, selectedDate, offTimeDate, recordsMonth]);
  const k50View = useMemo(() => ({ ...deviceView, attendance: leaveView.attendance }), [deviceView, leaveView]);
  const leaveTotal = (memberId, year) => leaveAllowance(users.find((member) => member.id === memberId), year);
  const leaveRemaining = (memberId, year) => leaveView.balances[year]?.[memberId] ?? leaveTotal(memberId, year);
  const punchDays = useMemo(() => recentPunchDays(k50Logs, k50Mappings), [k50Logs, k50Mappings]);
  const dayAttendance = k50View.attendance[selectedDate] || {};
  const attendancePageDay = k50View.attendance[selectedDate] || {};
  const todayAttendance = k50View.attendance[today()] || {};
  const outstanding = dues.filter((due) => due.status === 'unpaid');
  const attendancePagePresentCount = activeUsers.filter((user) => attendanceStatus(attendancePageDay[user.id]) === 'present').length;
  const presentTodayCount = activeUsers.filter((user) => attendanceStatus(todayAttendance[user.id]) === 'present').length;
  const outCount = activeUsers.filter((user) => laptops[user.id] === 'out').length;
  const monthDues = dues.filter((due) => recordMonthOf(due.amountDate || due.dueDate || due.createdAt) === recordsMonth);
  const monthExpenses = expenses.filter((expense) => recordMonthOf(expense.amountDate || expense.createdAt) === recordsMonth);
  const monthDemands = demands.filter((demand) => recordMonthOf(demand.requestedAt || demand.createdAt) === recordsMonth);
  const monthLeaves = leaves.filter((leave) => recordMonthOf(leave.startDate || leave.createdAt) <= recordsMonth && recordMonthOf(leave.endDate || leave.startDate || leave.createdAt) >= recordsMonth);
  const monthCashEntries = cashEntries.filter((entry) => recordMonthOf(entry.date || entry.createdAt) === recordsMonth);
  const spend = monthlySpend(cashEntries, expenses, spendMonth);
  const visibleExpenses = monthExpenses.filter((expense) => `${expense.details} ${expense.category}`.toLowerCase().includes(searchTerm.toLowerCase()));
  const expenseTotal = monthExpenses.reduce((sum, expense) => sum + Number(expense.amount), 0);
  const equipmentTotal = equipment.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const availableEquipment = equipment.filter((item) => item.status !== 'in-use').reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const inUseEquipment = equipment.filter((item) => item.status === 'in-use').reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const officeEquipmentTotal = officeEquipment.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const officeEquipmentCategoriesCount = new Set(officeEquipment.map((item) => item.category)).size;
  const filteredUsers = useMemo(() => activeUsers.filter((user) => `${user.name} ${user.contact ?? ''}`.toLowerCase().includes(searchTerm.toLowerCase())), [activeUsers, searchTerm]);
  const filteredEquipment = useMemo(() => equipment.filter((item) => (equipmentStatusFilter === 'all' || (equipmentStatusFilter === 'in-use' ? item.status === 'in-use' : item.status !== 'in-use')) && `${item.name} ${item.category} ${item.details} ${item.assignedTo} ${item.serial} ${item.notes}`.toLowerCase().includes(searchTerm.toLowerCase())), [equipment, equipmentStatusFilter, searchTerm]);
  const filteredOfficeEquipment = useMemo(() => officeEquipment.filter((item) => (officeEquipmentStatusFilter === 'all' || (officeEquipmentStatusFilter === 'in-use' ? item.status === 'in-use' : item.status !== 'in-use')) && `${item.name} ${item.category} ${item.details} ${item.assignedTo} ${item.serial} ${item.notes}`.toLowerCase().includes(searchTerm.toLowerCase())), [officeEquipment, officeEquipmentStatusFilter, searchTerm]);
  const filteredDemands = useMemo(() => monthDemands.filter((item) => `${item.title} ${item.details || ''} ${users.find((user) => user.id === item.userId)?.name || ''}`.toLowerCase().includes(searchTerm.toLowerCase())), [monthDemands, users, searchTerm]);
  const displayDate = shortDate(selectedDate, { weekday: 'long', month: 'long', day: 'numeric' });
  const effectiveDuesMember = duesMemberFilter === 'all' && users.length === 1 ? users[0].id : duesMemberFilter;
  const scopedDues = effectiveDuesMember === 'all' ? monthDues : monthDues.filter((due) => due.userId === effectiveDuesMember);
  const scopedOutstanding = scopedDues.filter((due) => due.status === 'unpaid');
  const scopedPaid = scopedDues.filter((due) => due.status === 'paid');
  const scopedOutstandingTotal = scopedOutstanding.reduce((sum, due) => sum + Number(due.amount), 0);
  const scopedPaidTotal = scopedPaid.reduce((sum, due) => sum + Number(due.amount), 0);
  const scopedMembersWithDues = new Set(scopedOutstanding.map((due) => due.userId)).size;
  const visibleDues = scopedDues.filter((due) => (users.find((user) => user.id === due.userId)?.name || '').toLowerCase().includes(searchTerm.toLowerCase()));
  const selectedDuesPerson = users.find((user) => user.id === effectiveDuesMember);
  const cashEntriesThroughMonth = cashEntries.filter((item) => recordMonthOf(item.date || item.createdAt) <= recordsMonth);
  const cashBalance = cashEntriesThroughMonth.reduce((total, item) => total + (item.type === 'deduction' ? -1 : 1) * Number(item.amount || 0), 0);
  const cashAdded = monthCashEntries.filter((item) => item.type !== 'deduction').reduce((total, item) => total + Number(item.amount || 0), 0);
  const cashDeducted = monthCashEntries.filter((item) => item.type === 'deduction').reduce((total, item) => total + Number(item.amount || 0), 0);
  const officeCashTotalBalance = cashEntries.reduce((total, item) => total + (item.type === 'deduction' ? -1 : 1) * Number(item.amount || 0), 0);
  const officeCashTotalAdded = cashEntries.filter((item) => item.type !== 'deduction').reduce((total, item) => total + Number(item.amount || 0), 0);
  const officeCashTotalDeducted = cashEntries.filter((item) => item.type === 'deduction').reduce((total, item) => total + Number(item.amount || 0), 0);
  const recentCashEntries = [...cashEntries].sort((a, b) => recordDateOf(b.date || b.createdAt).localeCompare(recordDateOf(a.date || a.createdAt)) || (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, 4);
  const cashLedgerRows = [...cashEntries].sort((a, b) => (a.date || a.createdAt || '').slice(0, 10).localeCompare((b.date || b.createdAt || '').slice(0, 10)) || (a.createdAt || '').localeCompare(b.createdAt || '')).reduce((items, entry) => {
    const previous = items.length ? items[items.length - 1].balance : 0;
    const balance = previous + (entry.type === 'deduction' ? -1 : 1) * Number(entry.amount || 0);
    items.push({ entry, balance });
    return items;
  }, []).filter(({ entry }) => recordMonthOf(entry.date || entry.createdAt) === recordsMonth).reverse();
  const offTimeAttendance = k50View.attendance[offTimeDate] || {};
  const offTimeEligibleUsers = users.filter((user) => ['present', 'short leave'].includes(attendanceStatus(offTimeAttendance[user.id])));
  const selectedDayOffTimes = offTimeEligibleUsers.flatMap((member) => {
    const record = k50View.offTimes.find((item) => item.date === offTimeDate && item.userId === member.id);
    const legacyArrival = attendance[offTimeDate]?.[member.id]?.arrivalTime;
    if (!record && !legacyArrival) return [];
    return [{ ...(record || { id: `${offTimeDate}__${member.id}`, date: offTimeDate, userId: member.id, breaks: [] }), arrivalTime: record?.arrivalTime ?? legacyArrival ?? '' }];
  });
  const offTimeMonth = offTimeDate.slice(0, 7);
  const offTimeWeekStart = weekStartDate(offTimeDate);
  const offTimeWeekEnd = dateOffset(offTimeWeekStart, 6);
  const weekPeriod = hoursPeriod(offTimeDate, 'week');
  const monthPeriod = hoursPeriod(offTimeDate, 'month');
  const quarterPeriod = hoursPeriod(offTimeDate, 'quarter');
  const halfYearPeriod = hoursPeriod(offTimeDate, 'half-year');
  const yearPeriod = hoursPeriod(offTimeDate, 'year');
  const periodsByMode = { week: weekPeriod, month: monthPeriod, quarter: quarterPeriod, 'half-year': halfYearPeriod, year: yearPeriod };
  const selectedHoursPeriod = periodsByMode[hoursMode];
  const offTimeSummaryUsers = users.filter((member) => member.active !== false || member.id === hoursMember || k50View.offTimes.some((record) => record.userId === member.id && record.date >= selectedHoursPeriod.start && record.date <= selectedHoursPeriod.end));
  const offTimeSummary = offTimeSummaryUsers.map((member) => {
    const eligibleLogs = k50View.offTimes.filter((record) => record.userId === member.id && ['present', 'short leave'].includes(attendanceStatus(k50View.attendance[record.date]?.[member.id]))).map((record) => withLegacyArrival(record, attendance));
    const week = summarizeHours(eligibleLogs, weekPeriod);
    const month = summarizeHours(eligibleLogs, monthPeriod);
    const quarter = summarizeHours(eligibleLogs, quarterPeriod);
    const halfYear = summarizeHours(eligibleLogs, halfYearPeriod);
    const year = summarizeHours(eligibleLogs, yearPeriod);
    return { member, weekMinutes: week.minutes, monthMinutes: month.minutes, monthDays: month.days, week, month, quarter, halfYear, year };
  });
  const visibleHoursSummary = offTimeSummary.filter(({ member }) => hoursMember === 'all' || member.id === hoursMember);
  const selectedHoursMember = users.find((member) => member.id === hoursMember);
  const memberHoursDetails = selectedHoursMember ? selectedHoursPeriod.dates.flatMap((date) => {
    const status = attendanceStatus(k50View.attendance[date]?.[selectedHoursMember.id]);
    const raw = ['present', 'short leave'].includes(status)
      ? k50View.offTimes.find((record) => record.date === date && record.userId === selectedHoursMember.id) : null;
    const timing = raw ? withLegacyArrival(raw, attendance) : null;
    return [{ date, status, timing }];
  }) : [];
  const offTimeDateLocked = isMonthlyAttendanceLocked(offTimeDate);
  const syncStatuses = [usersSync, attendanceSync, duesSync, laptopsSync, expensesSync, equipmentSync, officeEquipmentSync, demandsSync, cashSync, offTimeSync, leavesSync];
  const syncIssue = usersError || attendanceError || duesError || laptopsError || expensesError || equipmentError || officeEquipmentError || demandsError || cashError || offTimeError || leavesError;
  const syncLabel = syncStatuses.includes('error') ? 'Sync needs attention' : syncStatuses.includes('connecting') ? 'Connecting to cloud' : syncStatuses.includes('syncing') ? 'Syncing changes' : 'Changes synced';

  useEffect(() => {
    const finishPrint = () => { setPrintMode(false); setDuesInvoicePrint(false); document.title = 'BaseGrid — Team Manager'; };
    window.addEventListener('afterprint', finishPrint);
    return () => window.removeEventListener('afterprint', finishPrint);
  }, []);
  useEffect(() => {
    if (!dues.some((due) => due.dueDate && !due.amountDate)) return;
    setDues((current) => current.map(({ dueDate, ...due }) => ({ ...due, amountDate: due.amountDate || dueDate || due.createdAt || today() })));
  }, [dues, setDues]);

  const notify = (message) => { setNotice(message); window.setTimeout(() => setNotice(''), 2700); };
  const openUserModal = (user = null) => { setEditingUser(user); setEditingDemand(null); setEditingDue(null); setEditingExpense(null); setEditingEquipment(null); setEditingOfficeEquipment(null); setModal('user'); };
  const openDueModal = (due = null) => { setEditingDue(due); setEditingUser(null); setEditingExpense(null); setEditingEquipment(null); setEditingDemand(null); setModal('due'); };
  const closeModal = () => { setModal(null); setCashContextMonth(null); setEditingUser(null); setEditingDue(null); setEditingExpense(null); setEditingEquipment(null); setEditingOfficeEquipment(null); setEditingDemand(null); setEditingOffTime(null); setEditingLeave(null); setLeaveAdjustment(null); };
  const openLeaveAdjustment = (member, year) => { setLeaveAdjustment({ memberId: member.id, year }); setModal('leave-adjustment'); };
  const saveLeaveAdjustment = async (adjustment) => {
    const { memberId, year } = leaveAdjustment;
    const saved = await setUsers((current) => current.map((member) => member.id === memberId
      ? { ...member, leaveBonuses: { ...member.leaveBonuses, [year]: adjustment } } : member));
    if (saved) { closeModal(); notify('Leave allowance updated'); }
    return saved;
  };
  const openExpenseModal = (expense = null) => { setEditingExpense(expense); setEditingUser(null); setEditingDue(null); setEditingEquipment(null); setEditingDemand(null); setModal('expense'); };
  const openEquipmentModal = (item = null) => { setEditingEquipment(item); setEditingUser(null); setEditingDue(null); setEditingExpense(null); setEditingDemand(null); setModal('equipment'); };
  const openOfficeEquipmentModal = (item = null) => { setEditingOfficeEquipment(item); setEditingUser(null); setEditingDue(null); setEditingExpense(null); setEditingEquipment(null); setEditingDemand(null); setModal('office-equipment'); };
  const openDemandModal = (demand = null) => { setEditingDemand(demand); setEditingUser(null); setEditingDue(null); setEditingExpense(null); setEditingEquipment(null); setModal('demand'); };
  const openCashModal = () => { setCashContextMonth(null); setEditingUser(null); setEditingDue(null); setEditingExpense(null); setEditingEquipment(null); setEditingDemand(null); setModal('cash'); };
  const openMonthlyCashModal = () => { setCashContextMonth(spendMonth); setModal('cash'); };
  const openOffTimeModal = (user, record = null) => {
    if (isMonthlyAttendanceLocked(offTimeDate)) { notify('This month is closed. Arrival, departure, and breaks can no longer be changed.'); return; }
    if (!['present', 'short leave'].includes(attendanceStatus(k50View.attendance[offTimeDate]?.[user.id]))) { notify('Mark this team member Present or Short Leave first.'); return; }
    const legacyArrival = attendance[offTimeDate]?.[user.id]?.arrivalTime || '';
    setEditingOffTime({ user, record: { ...(record || {}), arrivalTime: record?.arrivalTime ?? legacyArrival } }); setModal('offTime');
  };
  const saveUser = (user) => {
    const isUpdate = users.some((current) => current.id === user.id);
    setUsers((current) => isUpdate ? current.map((person) => person.id === user.id ? user : person) : [...current, user]);
    closeModal(); notify(isUpdate ? `${user.name}'s details updated` : `${user.name} added to your team`);
  };
  const saveDue = (due) => {
    const isUpdate = dues.some((current) => current.id === due.id);
    setDues((current) => isUpdate ? current.map((item) => item.id === due.id ? due : item) : [due, ...current]);
    closeModal(); notify(isUpdate ? 'Due record updated' : 'Due added to the ledger');
  };
  const saveExpense = (expense) => {
    const isUpdate = expenses.some((current) => current.id === expense.id);
    const existingExpense = expenses.find((current) => current.id === expense.id);
    if (isPreviousWeekLocked(recordDateOf(existingExpense?.amountDate || existingExpense?.createdAt)) || isPreviousWeekLocked(recordDateOf(expense.amountDate || expense.createdAt))) { notify('Expenses from a closed week are locked and cannot be changed.'); return; }
    setExpenses((current) => isUpdate ? current.map((item) => item.id === expense.id ? expense : item) : [expense, ...current]);
    closeModal(); notify(isUpdate ? 'Expense record updated' : 'Expense added');
  };
  const saveEquipment = (item) => {
    const isUpdate = equipment.some((current) => current.id === item.id);
    setEquipment((current) => isUpdate ? current.map((record) => record.id === item.id ? item : record) : [item, ...current]);
    closeModal(); notify(isUpdate ? 'Equipment details updated' : 'Equipment added');
  };
  const saveOfficeEquipment = (item) => {
    const isUpdate = officeEquipment.some((current) => current.id === item.id);
    setOfficeEquipment((current) => isUpdate ? current.map((record) => record.id === item.id ? item : record) : [item, ...current]);
    closeModal(); notify(isUpdate ? 'Office equipment details updated' : 'Office equipment added');
  };
  const saveDemand = (demand) => {
    const isUpdate = demands.some((current) => current.id === demand.id);
    setDemands((current) => isUpdate ? current.map((item) => item.id === demand.id ? demand : item) : [demand, ...current]);
    closeModal(); notify(isUpdate ? 'Demand details updated' : 'Demand added');
  };
  const saveCashEntry = (entry) => {
    if (entry.type === 'opening' && cashEntries.some((item) => item.type === 'opening')) { notify('Opening balance has already been recorded.'); return; }
    const availableOnDate = cashEntries.filter((item) => (item.date || item.createdAt || '').slice(0, 10) <= entry.date).reduce((total, item) => total + (item.type === 'deduction' ? -1 : 1) * Number(item.amount || 0), 0);
    if (entry.type === 'deduction' && Number(entry.amount) > availableOnDate) { notify('Deduction cannot be greater than the cash balance on this date.'); return; }
    setCashEntries((current) => [entry, ...current]);
    closeModal(); notify('Office cash record added');
  };
  const toggleCashEntryType = (entry) => {
    if (entry.type === 'opening') return;
    const nextType = entry.type === 'deduction' ? 'addition' : 'deduction';
    if (nextType === 'deduction') {
      let runningBalance = 0;
      const sorted = [...cashEntries].sort((a, b) => recordDateOf(a.date || a.createdAt).localeCompare(recordDateOf(b.date || b.createdAt)) || (a.createdAt || '').localeCompare(b.createdAt || ''));
      for (const item of sorted) {
        const itemType = item.id === entry.id ? nextType : item.type;
        runningBalance += (itemType === 'deduction' ? -1 : 1) * Number(item.amount || 0);
        if (runningBalance < 0) { notify('This change would make the cash balance negative.'); return; }
      }
    }
    setCashEntries((current) => current.map((item) => item.id === entry.id ? { ...item, type: nextType } : item));
    notify(`Cash record switched to ${nextType}`);
  };
  const saveLeave = (leave) => {
    const isUpdate = leaves.some((current) => current.id === leave.id);
    setLeaves((current) => isUpdate ? current.map((item) => item.id === leave.id ? leave : item) : [leave, ...current]);
    closeModal(); notify(isUpdate ? 'Leave request updated' : 'Leave request added');
  };
  const updateLeaveApproval = (leave, approval) => {
    setLeaves((current) => current.map((item) => item.id === leave.id ? { ...item, approvals: { teamLead: false, itLead: false, ceo: false, ...(item.approvals || {}), [approval]: !item.approvals?.[approval] }, updatedAt: today() } : item));
  };
  const removeLeave = (leave) => {
    if (!window.confirm(`Remove the leave request for ${users.find((user) => user.id === leave.userId)?.name || 'this member'}?`)) return;
    setLeaves((current) => current.filter((item) => item.id !== leave.id));
    notify('Leave request removed');
  };
  const saveOffTime = async (record) => {
    if (isMonthlyAttendanceLocked(record.date)) { notify('This month is closed. Arrival, departure, and breaks can no longer be changed.'); return; }
    if (!['present', 'short leave'].includes(attendanceStatus(k50View.attendance[record.date]?.[record.userId]))) { notify('Only team members marked Present or Short Leave can have departure and break times.'); return; }
    const saved = await setOffTimes((current) => current.some((item) => item.id === record.id)
      ? current.map((item) => item.id === record.id ? record : item)
      : [record, ...current]);
    if (!saved) { notify('Timing could not be saved. Check Firebase sync and published rules.'); return; }
    setEditingOffTime(null); closeModal(); notify('Arrival, departure, and break times saved');
  };
  const updateDemandStatus = (demand, field, value) => {
    setDemands((current) => current.map((item) => item.id === demand.id ? { ...item, [field]: value, updatedAt: today() } : item));
    notify(field === 'approvalStatus' ? `Demand marked ${value === 'approved' ? 'approved' : 'not approved'}` : `Demand marked ${value === 'given' ? 'given' : 'not given'}`);
  };
  const removeDemand = (demand) => {
    if (!window.confirm(`Remove the demand “${demand.title}”?`)) return;
    setDemands((current) => current.filter((item) => item.id !== demand.id));
    notify('Demand removed');
  };
  const removeExpense = (expense) => {
    if (isPreviousWeekLocked(recordDateOf(expense.amountDate || expense.createdAt))) { notify('Expenses from a closed week are locked and cannot be changed.'); return; }
    if (!window.confirm(`Remove expense “${expense.details}”?`)) return;
    setExpenses((current) => current.filter((item) => item.id !== expense.id));
    notify('Expense removed');
  };
  const removeEquipment = (item) => {
    if (!window.confirm(`Remove ${item.name} from the equipment register?`)) return;
    setEquipment((current) => current.filter((record) => record.id !== item.id));
    notify('Equipment removed');
  };
  const removeOfficeEquipment = (item) => {
    if (!window.confirm(`Remove ${item.name} from the office equipment register?`)) return;
    setOfficeEquipment((current) => current.filter((record) => record.id !== item.id));
    notify('Office equipment removed');
  };
  const removeMember = (user) => {
    const unpaid = dues.filter((due) => due.userId === user.id && due.status === 'unpaid').reduce((sum, due) => sum + Number(due.amount), 0);
    const balanceMessage = unpaid ? ` Outstanding dues of ${money(unpaid)} will remain in the ledger.` : '';
    if (!window.confirm(`Remove ${user.name} from the active team? Their attendance and payment history will be kept.${balanceMessage}`)) return;
    setUsers((current) => current.map((person) => person.id === user.id ? { ...person, active: false, leftAt: today() } : person));
    notify(`${user.name} removed from the active team`);
  };
  const setStatus = (userId, status) => {
    if (isMonthlyAttendanceLocked(selectedDate)) { notify('This month is closed. Attendance can no longer be changed.'); return; }
    const displayedValue = k50View.attendance[selectedDate]?.[userId];
    setAttendance((current) => ({ ...current, [selectedDate]: {
      ...(current[selectedDate] || {}), [userId]: toggleAttendanceMark(displayedValue, status),
    } }));
  };
  const markAllPresent = () => {
    if (isMonthlyAttendanceLocked(selectedDate)) { notify('This month is closed. Attendance can no longer be changed.'); return; }
    setAttendance((current) => ({ ...current, [selectedDate]: { ...(current[selectedDate] || {}), ...Object.fromEntries(activeUsers.map((user) => [user.id, { status: 'present' }])) } }));
    notify(`Everyone marked present for ${shortDate(selectedDate, { month: 'short', day: 'numeric' })}`);
  };
  const changeDate = (delta) => {
    const date = new Date(`${selectedDate}T12:00:00`); date.setDate(date.getDate() + delta); setSelectedDate(dateKey(date));
  };
  const changeMonth = (value) => { if (value) setSelectedDate(`${value}-01`); };
  const monthDays = useMemo(() => {
    const [year, month] = selectedMonth.split('-').map(Number);
    const days = new Date(year, month, 0).getDate();
    return Array.from({ length: days }, (_, i) => `${selectedMonth}-${pad(i + 1)}`);
  }, [selectedMonth]);
  const selectedMonthRecords = monthDays.flatMap((date) => Object.entries(k50View.attendance[date] || {}).map(([userId, value]) => ({ date, userId, ...attendanceRecord(value) }))).filter((record) => record.status);

  const exportAttendance = () => {
    const records = [['Date', 'Name', 'Role', 'Status', 'Review']];
    const summary = [['Date', 'Present', 'Leave', 'Short leave', 'WFH', 'Absent', 'Not marked']];
    const archivedUsers = users.filter((user) => user.active === false);
    for (const date of monthDays) {
      const dayUsers = [...activeUsers, ...archivedUsers.filter((user) => k50View.attendance[date]?.[user.id])];
      for (const user of dayUsers) {
        const record = attendanceRecord(k50View.attendance[date]?.[user.id]);
        records.push([date, user.name, user.role, attendanceStatusLabel(record.status), record.needsReview ? 'Needs review' : '']);
      }
      const statuses = dayUsers.map((user) => attendanceStatus(k50View.attendance[date]?.[user.id]) || '');
      summary.push([date, ...attendanceStatuses.map((status) => statuses.filter((value) => value === status).length), statuses.filter((value) => !value).length]);
    }
    const people = [...activeUsers, ...archivedUsers.filter((user) => monthDays.some((date) => k50View.attendance[date]?.[user.id]))];
    const personSummary = [['Team member', 'Role', 'Present days', 'Leave days', 'Short leave days', 'WFH days', 'Absent days', 'Annual leave remaining']];
    for (const user of people) {
      const memberRecords = selectedMonthRecords.filter((record) => record.userId === user.id);
      const count = (status) => memberRecords.filter((record) => attendanceStatus(record) === status).length;
      personSummary.push([user.name, user.role, count('present'), count('leave'), count('short leave'), count('wfh'), count('absent'), leaveRemaining(user.id, selectedMonth.slice(0, 4))]);
    }
    downloadWorkbook(`attendance-${selectedMonth}.xlsx`, [{ name: 'Daily records', rows: records }, { name: 'Daily summary', rows: summary }, { name: 'Person summary', rows: personSummary }]);
    notify('Attendance Excel workbook downloaded');
  };
  const printReport = (title) => { document.title = `BaseGrid — ${title}`; setPrintMode(true); window.setTimeout(() => window.print(), 120); };
  const exportWeeklyTimesheet = () => {
    const byId = Object.fromEntries(users.map((user) => [user.id, user]));
    const summary = [['Team member', 'Role', 'Weekly net hours', 'CR', 'DR'], ...offTimeSummary.map(({ member, weekMinutes, week }) => [member.name, member.role, formatHours(weekMinutes), formatHours(week.credit), formatHours(week.debit)])];
    const details = [['Date', 'Team member', 'Arrival', 'Departure', 'Breaks', 'Net hours', 'Review'],
      ...k50View.offTimes.filter((record) => record.date >= offTimeWeekStart && record.date <= offTimeWeekEnd && ['present', 'short leave'].includes(attendanceStatus(k50View.attendance[record.date]?.[record.userId])))
        .sort((a, b) => a.date.localeCompare(b.date)).map((record) => {
          const timing = withLegacyArrival(record, attendance);
          return [record.date, byId[record.userId]?.name || 'Removed member', timing.arrivalTime || '', departureDisplay(timing), breakDetails(timing), timing.arrivalTime && timing.departureTime ? formatHours(workedMinutes(timing)) : '', timing.needsReview ? 'Needs review' : ''];
        })];
    downloadWorkbook(`weekly-timesheet-${offTimeWeekStart}.xlsx`, [{ name: 'Weekly totals', rows: summary }, { name: 'Daily timings', rows: details }]);
  };
  const printDuesInvoices = () => { document.title = `BaseGrid — dues-invoices-${recordsMonth}`; setDuesInvoicePrint(true); setPrintMode(true); window.setTimeout(() => window.print(), 120); };
  const exportDues = () => {
    const byId = Object.fromEntries(users.map((user) => [user.id, user]));
    const records = [['Name', 'Description', 'Amount (PKR)', 'Amount date', 'Status'], ...monthDues.map((due) => [byId[due.userId]?.name || 'Removed member', due.description, due.amount, due.amountDate || due.dueDate || due.createdAt || '', due.status])];
    const summary = [['Team member', 'Unpaid total (PKR)', 'Paid total (PKR)', 'Open items']];
    for (const user of users) {
      const memberDues = monthDues.filter((due) => due.userId === user.id);
      summary.push([user.name, memberDues.filter((due) => due.status === 'unpaid').reduce((total, due) => total + Number(due.amount), 0), memberDues.filter((due) => due.status === 'paid').reduce((total, due) => total + Number(due.amount), 0), memberDues.filter((due) => due.status === 'unpaid').length]);
    }
    downloadWorkbook(`dues-summary-${recordsMonth}.xlsx`, [{ name: 'Due records', rows: records }, { name: 'Member summary', rows: summary }]);
    notify('Dues Excel workbook downloaded');
  };
  const exportExpenses = () => {
    const rows = [['Amount date', 'Details', 'Category', 'Amount (PKR)'], ...monthExpenses.map((expense) => [expense.amountDate || expense.createdAt || '', expense.details, expense.category, expense.amount])];
    downloadWorkbook(`basegrid-expenses-${recordsMonth}.xlsx`, [{ name: 'Bills and expenses', rows }]);
    notify('Expense Excel workbook downloaded');
  };
  const exportEquipment = () => {
    const rows = [['Equipment', 'Category', 'Details / model', 'Quantity', 'Status', 'Assigned to', 'Serial / asset tag', 'Notes'], ...equipment.map((item) => [item.name, item.category, item.details || '', Number(item.quantity) || 0, item.status === 'in-use' ? 'In use' : 'Available', item.assignedTo || '', item.serial || '', item.notes || ''])];
    downloadWorkbook(`basegrid-it-equipment-${today()}.xlsx`, [{ name: 'IT equipment', rows }]);
    notify('IT equipment Excel workbook downloaded');
  };
  const exportOfficeEquipment = () => {
    const rows = [['Item', 'Category', 'Details', 'Quantity', 'Status', 'Location / assigned to', 'Asset tag', 'Notes'], ...officeEquipment.map((item) => [item.name, item.category, item.details || '', Number(item.quantity) || 0, item.status === 'in-use' ? 'In use' : 'Available', item.assignedTo || '', item.serial || '', item.notes || ''])];
    downloadWorkbook(`basegrid-office-equipment-${today()}.xlsx`, [{ name: 'Office equipment', rows }]);
    notify('Office equipment Excel workbook downloaded');
  };
  const exportDemands = () => {
    const byId = Object.fromEntries(users.map((user) => [user.id, user]));
    const rows = [['Request date', 'Requested by', 'Demand / item', 'Quantity', 'Details / reason', 'Approval', 'Given'], ...monthDemands.map((demand) => [demand.requestedAt || demand.createdAt || '', byId[demand.userId]?.name || 'Removed member', demand.title, Number(demand.quantity) || 1, demand.details || '', demand.approvalStatus === 'approved' ? 'Approved' : 'Not approved', demand.fulfillmentStatus === 'given' ? 'Given' : 'Not given'])];
    downloadWorkbook(`basegrid-demands-${recordsMonth}.xlsx`, [{ name: 'Demand requests', rows }]);
    notify('Demand requests Excel workbook downloaded');
  };
  const exportAllData = () => {
    const range = getReportRange(exportRangeType, exportMonth, exportWeekDate);
    const byId = Object.fromEntries(users.map((user) => [user.id, user]));
    const attendanceRows = [['Date', 'Team member', 'Role', 'Status']];
    const attendanceSummary = [['Date', 'Present', 'Leave', 'Short leave', 'WFH', 'Absent', 'Records']];
    for (const date of Object.keys(attendance).sort().filter((value) => dateIsInRange(value, range))) {
      const daily = Object.entries(attendance[date] || {}).map(([userId, value]) => [userId, attendanceRecord(value)]).filter(([, record]) => Boolean(record.status));
      for (const [userId, record] of daily) attendanceRows.push([date, byId[userId]?.name || 'Removed member', byId[userId]?.role || '', attendanceStatusLabel(record.status)]);
      attendanceSummary.push([date, ...attendanceStatuses.map((status) => daily.filter(([, record]) => record.status === status).length), daily.length]);
    }
    const attendanceRecords = Object.keys(attendance).filter((date) => dateIsInRange(date, range)).flatMap((date) => Object.entries(attendance[date] || {}).map(([userId, value]) => ({ date, userId, ...attendanceRecord(value) }))).filter((record) => record.status);
    const personAttendanceRows = [['Team member', 'Role', 'Present days', 'Leave days', 'Short leave days', 'WFH days', 'Absent days']];
    for (const member of users) {
      const records = attendanceRecords.filter((record) => record.userId === member.id);
      if (member.active === false && !records.length) continue;
      const count = (status) => records.filter((record) => record.status === status).length;
      personAttendanceRows.push([member.name, member.role, count('present'), count('leave'), count('short leave'), count('wfh'), count('absent')]);
    }
    const dueItems = dues.filter((due) => dateIsInRange(due.amountDate || due.dueDate || due.createdAt, range));
    const dueRows = [['Amount date', 'Team member', 'Description', 'Amount (PKR)', 'Status', 'Paid date'], ...dueItems.map((due) => [due.amountDate || due.dueDate || due.createdAt || '', byId[due.userId]?.name || 'Removed member', due.description, due.amount, due.status, due.paidAt || ''])];
    const duesSummary = [['Team member', 'Unpaid total (PKR)', 'Paid total (PKR)', 'Open items']];
    for (const user of users) {
      const records = dueItems.filter((due) => due.userId === user.id);
      duesSummary.push([user.name, records.filter((due) => due.status === 'unpaid').reduce((sum, due) => sum + Number(due.amount), 0), records.filter((due) => due.status === 'paid').reduce((sum, due) => sum + Number(due.amount), 0), records.filter((due) => due.status === 'unpaid').length]);
    }
    const expenseItems = expenses.filter((expense) => dateIsInRange(expense.amountDate || expense.createdAt, range));
    const expenseRows = [['Amount date', 'Details', 'Category', 'Amount (PKR)'], ...expenseItems.map((expense) => [expense.amountDate || expense.createdAt || '', expense.details, expense.category, expense.amount])];
    const demandItems = demands.filter((demand) => dateIsInRange(demand.requestedAt || demand.createdAt, range));
    const demandRows = [['Request date', 'Requested by', 'Demand / item', 'Quantity', 'Details / reason', 'Approval', 'Given'], ...demandItems.map((demand) => [demand.requestedAt || demand.createdAt || '', byId[demand.userId]?.name || 'Removed member', demand.title, Number(demand.quantity) || 1, demand.details || '', demand.approvalStatus === 'approved' ? 'Approved' : 'Not approved', demand.fulfillmentStatus === 'given' ? 'Given' : 'Not given'])];
    const categorySummary = [['Category', 'Records', 'Total (PKR)']];
    for (const category of [...new Set(expenseItems.map((item) => item.category))].sort()) {
      const entries = expenseItems.filter((item) => item.category === category);
      categorySummary.push([category, entries.length, entries.reduce((sum, item) => sum + Number(item.amount), 0)]);
    }
    const memberRows = [['Name', 'Role', 'Contact', 'Status', 'Joined', 'Left date'], ...users.map((user) => [user.name, user.role, user.contact || '', user.active === false ? 'Removed' : 'Active', user.createdAt || '', user.leftAt || ''])];
    const laptopRows = [['Team member', 'Device', 'Status', 'Last updated'], ...users.map((user) => [user.name, 'Laptop', laptops[user.id] === 'out' ? 'Out' : 'In', laptops[`${user.id}:updated`] || ''])];
    const equipmentRows = [['Equipment', 'Category', 'Details / model', 'Quantity', 'Status', 'Assigned to', 'Serial / asset tag', 'Notes'], ...equipment.map((item) => [item.name, item.category, item.details || '', Number(item.quantity) || 0, item.status === 'in-use' ? 'In use' : 'Available', item.assignedTo || '', item.serial || '', item.notes || ''])];
    const officeEquipmentRows = [['Item', 'Category', 'Details', 'Quantity', 'Status', 'Location / assigned to', 'Asset tag', 'Notes'], ...officeEquipment.map((item) => [item.name, item.category, item.details || '', Number(item.quantity) || 0, item.status === 'in-use' ? 'In use' : 'Available', item.assignedTo || '', item.serial || '', item.notes || ''])];
    const cashItems = cashEntries.filter((entry) => dateIsInRange(entry.date || entry.createdAt, range));
    const cashBalanceForRange = cashEntries.filter((entry) => !range.end || (entry.date || entry.createdAt || '').slice(0, 10) <= range.end).reduce((sum, entry) => sum + (entry.type === 'deduction' ? -1 : 1) * Number(entry.amount || 0), 0);
    const cashRows = [['Date', 'Type', 'Reason', 'Amount (PKR)'], ...cashItems.map((entry) => [entry.date || entry.createdAt || '', entry.type === 'opening' ? 'Opening balance' : entry.type === 'deduction' ? 'Deduction' : 'Addition', entry.reason || '', Number(entry.amount) || 0])];
    const offTimeItems = offTimes.filter((record) => dateIsInRange(record.date, range) && ['present', 'short leave'].includes(attendanceStatus(attendance[record.date]?.[record.userId])));
    const offTimeRows = [['Date', 'Team member', 'Arrival time', 'Departure time', 'Break start', 'Break end', 'Net hours'], ...offTimeItems.flatMap((record) => {
      const name = byId[record.userId]?.name || 'Removed member';
      return record.breaks?.length ? record.breaks.map((item) => [record.date, name, record.arrivalTime || '', departureDisplay(record), item.start || '', item.end || '', formatHours(workedMinutes(record))]) : [[record.date, name, record.arrivalTime || '', departureDisplay(record), '', '', formatHours(workedMinutes(record))]];
    })];
    const leaveItems = leaves.filter((leave) => dateIsInRange(leave.startDate || leave.createdAt, range) || dateIsInRange(leave.endDate || leave.startDate || leave.createdAt, range) || ((leave.startDate || '') <= range.start && (leave.endDate || leave.startDate || '') >= range.end));
    const leaveRows = [['Leave from', 'Leave through', 'Team member', 'Reason', 'Team Lead', 'IT Lead', 'CEO'], ...leaveItems.map((leave) => [leave.startDate || '', leave.endDate || leave.startDate || '', byId[leave.userId]?.name || 'Removed member', leave.reason || '', leave.approvals?.teamLead ? 'Approved' : 'Pending', leave.approvals?.itLead ? 'Approved' : 'Pending', leave.approvals?.ceo ? 'Approved' : 'Pending'])];
    const activeLaptopCount = activeUsers.length - outCount;
    const summaryRows = [
      ['BaseGrid — Company data export', ''],
      ['Period', range.label],
      ['Generated', today()],
      ['TEAM', ''],
      ['Active members', activeUsers.length],
      ['ATTENDANCE', ''],
      ['Attendance records in period', attendanceRows.length - 1],
      ['People with attendance records', personAttendanceRows.length - 1],
      ['DUES & PAYMENTS', ''],
      ['Due records in period', dueItems.length],
      ['Unpaid dues in period (PKR)', dueItems.filter((due) => due.status === 'unpaid').reduce((sum, due) => sum + Number(due.amount), 0)],
      ['Paid dues in period (PKR)', dueItems.filter((due) => due.status === 'paid').reduce((sum, due) => sum + Number(due.amount), 0)],
      ['OTHER BILLS & EXPENSES', ''],
      ['Other bills/expenses in period (PKR)', expenseItems.reduce((sum, item) => sum + Number(item.amount), 0)],
      ['DEMAND REQUESTS', ''],
      ['Demand requests in period', demandItems.length],
      ['Approved requests', demandItems.filter((item) => item.approvalStatus === 'approved').length],
      ['Given requests', demandItems.filter((item) => item.fulfillmentStatus === 'given').length],
      ['LAPTOP REGISTER', ''],
      ['Current laptops in', activeLaptopCount],
      ['Current laptops out', outCount],
      ['IT EQUIPMENT', ''],
      ['Equipment records', equipment.length],
      ['Equipment quantity available', availableEquipment],
      ['Equipment quantity in use', inUseEquipment],
      ['OFFICE EQUIPMENT', ''],
      ['Office equipment records', officeEquipment.length],
      ['Office equipment total quantity', officeEquipmentTotal],
      ['OFFICE CASH', ''],
      ['Office cash balance (PKR)', cashBalanceForRange],
      ['Office cash transactions in period', cashItems.length],
      ['DEPARTURE & BREAKS', ''],
      ['Departure records in period', offTimeItems.length],
      ['LEAVE REQUESTS', ''],
      ['Leave requests in period', leaveItems.length],
    ];
    const rangeSlug = exportRangeType === 'month' ? range.start.slice(0, 7) : exportRangeType === 'week' ? `week-of-${range.start}` : 'overall';
    downloadWorkbook(`basegrid-company-data-${rangeSlug}.xlsx`, [
      { name: 'Summary', rows: summaryRows },
      { name: 'Members', rows: memberRows },
      { name: 'Attendance', rows: attendanceRows },
      { name: 'Daily attendance', rows: attendanceSummary },
      { name: 'Member attendance', rows: personAttendanceRows },
      { name: 'Member dues', rows: dueRows },
      { name: 'Dues summary', rows: duesSummary },
      { name: 'Other expenses', rows: expenseRows },
      { name: 'Expense summary', rows: categorySummary },
      { name: 'Demand requests', rows: demandRows },
      { name: 'Laptop register', rows: laptopRows },
      { name: 'IT equipment', rows: equipmentRows },
      { name: 'Office equipment', rows: officeEquipmentRows },
      { name: 'Office cash', rows: cashRows },
      { name: 'Off time and breaks', rows: offTimeRows },
      { name: 'Leave requests', rows: leaveRows },
    ]);
    notify(`Company workbook downloaded · ${range.label}`);
  };

  const navItems = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard, section: 'WORKSPACE' },
    { id: 'attendance', label: 'Attendance', icon: CalendarDays },
    { id: 'leaves', label: 'Leave requests', icon: CalendarDays },
    { id: 'office-cash', label: 'Office cash', icon: Banknote },
    { id: 'off-time', label: 'Off time & breaks', icon: Coffee },
    { id: 'dues', label: 'Dues & payments', icon: Wallet, badge: outstanding.length || null },
    { id: 'expenses', label: 'Other bills / expenses', icon: Banknote },
    { id: 'it-equipment', label: 'IT Equipment', icon: Boxes },
    { id: 'office-equipment', label: 'Office Equipment', icon: ClipboardList },
    { id: 'demands', label: 'Demands', icon: ClipboardList },
    { id: 'laptops', label: 'Laptop register', icon: Laptop },
    { id: 'settings', label: 'Settings', icon: Settings2 },
  ];
  const tabTitles = { overview: 'Overview', attendance: 'Attendance', leaves: 'Leave requests', 'office-cash': 'Office cash', 'off-time': 'Off time & breaks', dues: 'Dues & payments', expenses: 'Other bills / expenses', 'it-equipment': 'IT Equipment', 'office-equipment': 'Office Equipment', demands: 'Demand requests', laptops: 'Laptop register', settings: 'Settings' };

  return <div className={`app-shell ${mobileMenuOpen ? 'mobile-menu-active' : ''}`}>
    {mobileMenuOpen && <button className="mobile-menu-scrim" aria-label="Close navigation menu" onClick={() => setMobileMenuOpen(false)} />}
    <aside className={`sidebar ${mobileMenuOpen ? 'sidebar-open' : ''}`} id="primary-navigation">
      <button className="mobile-drawer-close" aria-label="Close navigation menu" onClick={() => setMobileMenuOpen(false)}><X size={19} /></button>
      <div className="brand"><img className="brand-logo" src={companyLogo} alt="BaseGrid" /></div>
      <div className="workspace-select"><span className="workspace-avatar">BG</span><span className="workspace-copy"><b>BaseGrid</b><small>Company workspace</small></span><ChevronDown size={15} className="muted-icon" /></div>
      <div className="side-label">WORKSPACE</div>
      <nav className="side-nav" aria-label="Main navigation">{navItems.map((item) => {
        const Icon = item.icon;
        return <button key={item.id} onClick={() => { setActiveTab(item.id); setSearchTerm(''); setMobileMenuOpen(false); }} className={`nav-item ${activeTab === item.id ? 'nav-active' : ''}`}><Icon size={18} strokeWidth={1.8} /><span>{item.label}</span>{item.badge && <span className="nav-badge">{item.badge}</span>}</button>;
      })}</nav>
      <div className="side-divider" />
      <div className="sidebar-spacer" />
      <div className="storage-card"><span className="storage-mark"><ShieldCheck size={17} /></span><div><b>Shared company workspace</b><p>{syncIssue || (syncLabel === 'Changes synced' ? 'Cloud-synced across devices.' : syncLabel)}</p></div><button title={syncIssue || 'Workspace data syncs through Firebase'} onClick={() => notify(syncIssue || syncLabel)} aria-label="About cloud sync"><ArrowUpRight size={15} /></button></div>
      <div className="profile-row"><span className="profile-avatar">BG</span><div className="profile-copy"><b>BaseGrid</b><small>Team management</small></div><MoreHorizontal size={18} className="muted-icon" /></div>
    </aside>

    <main className="main-area">
      <header className="topbar"><button className="mobile-menu-toggle" aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'} aria-expanded={mobileMenuOpen} aria-controls="primary-navigation" onClick={() => setMobileMenuOpen((open) => !open)}>{mobileMenuOpen ? <X size={20} /> : <Menu size={21} />}</button><div className="breadcrumb"><span>BaseGrid</span><span className="crumb-slash">/</span><b>{tabTitles[activeTab]}</b></div><div className="topbar-right"><span className={`today-chip ${syncStatuses.includes('error') ? 'sync-error' : ''}`} title={syncIssue || 'Your records are shared with the workspace'}><span className="live-dot" /> {syncLabel}</span><button className="help-button" onClick={() => notify('Tip: export your records regularly to keep a backup')}><CircleHelp size={17} /><span>Help</span></button><button className="profile-avatar top-profile sign-out-button" title="Sign out" aria-label="Sign out" onClick={onSignOut}><LogOut size={14} /></button></div></header>
      <div className="page-content">
        {activeTab === 'overview' && <>
          <div className="welcome-row"><div><div className="eyebrow">{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).toUpperCase()}</div><h1>BaseGrid at a glance.</h1><p className="page-subtitle">Attendance, member dues, and laptop tracking for your team.</p></div><button className="button button-primary" onClick={() => openUserModal()}><UserRoundPlus size={17} /> Add a member</button></div>
          <div className="stats-grid">
            <StatCard label="Team members" value={activeUsers.length} note="People in your workspace" icon={Users} tone="green" action={<span className="delta-pill">Active</span>} />
            <StatCard label="Present today" value={`${presentTodayCount} / ${activeUsers.length}`} note={activeUsers.length ? `${Math.round((presentTodayCount / activeUsers.length) * 100)}% of your team` : 'No attendance recorded'} icon={CheckCheck} tone="blue" action={<span className="tiny-date">{shortDate(today(), { month: 'short', day: 'numeric' })}</span>} />
            <StatCard label="Office cash held" value={money(officeCashTotalBalance)} note={`${money(officeCashTotalAdded)} added · ${money(officeCashTotalDeducted)} deducted`} icon={Wallet} tone="amber" action={<span className="tiny-date">Cash</span>} />
            <StatCard label="Laptops out" value={outCount} note="Currently checked out" icon={Laptop} tone="violet" action={<span className="tiny-date">{activeUsers.length} tracked</span>} />
          </div>
          <section className="panel monthly-spend-panel">
            <div className="panel-heading ledger-heading"><div><span className="section-kicker">MONTHLY EXPENDITURE</span><h2>Total cash spend</h2></div>
              <div className="ledger-actions"><label className="month-picker"><CalendarDays size={15} /><input type="month" aria-label="Choose spending month" value={spendMonth} onChange={(event) => { if (event.target.value) setSpendMonth(event.target.value); }} /></label><button className="button button-primary button-small" onClick={openMonthlyCashModal}><Plus size={15} /> Add cash record</button></div>
            </div>
            <div className="spend-breakdown"><div><small>{monthLabel(spendMonth)} total</small><b>{money(spend.total)}</b></div><div><small>Office cash deductions</small><b>{money(spend.cash)}</b></div><div><small>Other bills / expenses</small><b>{money(spend.bills)}</b></div></div>
          </section>
          <div className="dashboard-grid">
            <section className="panel attendance-panel"><div className="panel-heading"><div><span className="section-kicker">YOUR TEAM</span><h2>Daily attendance</h2></div><button className="text-button" onClick={() => setActiveTab('attendance')}>View attendance <ArrowRight size={15} /></button></div>
              <div className="panel-toolbar"><div className="date-control"><button className="mini-icon-button" aria-label="Previous day" onClick={() => changeDate(-1)}><ArrowLeft size={15} /></button><span>{displayDate}</span><button className="mini-icon-button" aria-label="Next day" onClick={() => changeDate(1)}><ArrowRight size={15} /></button></div><button className="button button-soft button-small" onClick={markAllPresent} disabled={!activeUsers.length || isMonthlyAttendanceLocked(selectedDate)}><Check size={14} /> Mark all present</button></div>
              <MemberAttendance users={filteredUsers.slice(0, 6)} allUsers={activeUsers} statuses={dayAttendance} onSetStatus={setStatus} locked={isMonthlyAttendanceLocked(selectedDate)} variant="overview" emptyAction={() => openUserModal()} />
              {activeUsers.length > 6 && <button className="table-footer-button" onClick={() => setActiveTab('attendance')}>See all {activeUsers.length} team members <ArrowRight size={14} /></button>}
            </section>
            <section className="panel due-overview-panel cash-overview-panel"><div className="panel-heading"><div><span className="section-kicker">MONEY TRACKER</span><h2>Office cash summary</h2></div><button className="round-plus" aria-label="Add office cash record" onClick={openMonthlyCashModal}><Plus size={17} /></button></div>
              <div className="cash-overview-balance"><span>Cash currently held</span><b>{money(officeCashTotalBalance)}</b><div><span className="cash-added">+ {money(officeCashTotalAdded)} added</span><span className="cash-deducted">− {money(officeCashTotalDeducted)} deducted</span></div></div>
              {recentCashEntries.length ? <div className="cash-recent-list">{recentCashEntries.map((entry) => <div className="cash-recent-row" key={entry.id}><span className={`cash-recent-icon ${entry.type === 'deduction' ? 'cash-recent-out' : 'cash-recent-in'}`}>{entry.type === 'deduction' ? '−' : '+'}</span><span><b>{entry.reason}</b><small>{shortDate(entry.date || entry.createdAt)}</small></span><strong className={entry.type === 'deduction' ? 'cash-deducted' : 'cash-added'}>{entry.type === 'deduction' ? '− ' : '+ '}{money(entry.amount)}</strong></div>)}<button className="view-all-link" onClick={() => setActiveTab('office-cash')}>View cash ledger <ArrowRight size={14} /></button></div>
              : <div className="mini-empty"><span className="mini-empty-icon"><Banknote size={18} /></span><b>No office cash recorded</b><p>Start with the current balance and log every addition or deduction.</p><button onClick={() => setModal('cash-opening')}>Set opening balance <ArrowRight size={13} /></button></div>}
            </section>
          </div>
          <section className="panel quick-panel"><div className="quick-heading"><div><span className="section-kicker">QUICK ACCESS</span><h2>Keep things moving</h2></div><p>Jump straight into what you need.</p></div><div className="quick-grid">
            <button className="quick-card" onClick={() => setActiveTab('attendance')}><span className="quick-icon q-blue"><CalendarDays size={18} /></span><span><b>Take attendance</b><small>Record today's check-in</small></span><ArrowUpRight size={16} className="quick-arrow" /></button>
            <button className="quick-card" onClick={() => setActiveTab('laptops')}><span className="quick-icon q-purple"><Laptop size={18} /></span><span><b>Laptop register</b><small>See who has a device</small></span><ArrowUpRight size={16} className="quick-arrow" /></button>
            <button className="quick-card" onClick={() => { setActiveTab('dues'); exportDues(); }}><span className="quick-icon q-green"><Download size={18} /></span><span><b>Export dues summary</b><small>Download an Excel-ready sheet</small></span><ArrowUpRight size={16} className="quick-arrow" /></button>
          </div></section>
          <footer className="page-footer"><span>BaseGrid · Team management</span><span>Shared with signed-in workspace users <span className="footer-dot">·</span> <button onClick={() => notify(syncIssue || syncLabel)}>About your data</button></span></footer>
        </>}

        {activeTab === 'attendance' && <>
          <div className="welcome-row page-title-row"><div><div className="eyebrow">TEAM MANAGEMENT</div><h1>Attendance</h1><p className="page-subtitle">A day-by-day record of who's here.</p></div><div className="title-actions"><button className="button button-quiet" onClick={() => printReport(`attendance-${selectedMonth}`)}><Printer size={16} /> Save as PDF</button><button className="button button-primary" onClick={exportAttendance}><Download size={16} /> Export Excel</button></div></div>
          <K50SyncNote lastSynced={k50LastSynced} unavailable={k50Unavailable} />
          <K50PunchDates days={punchDays} unavailable={k50Unavailable} selected={selectedDate} onSelect={setSelectedDate} />
          <K50MappingPanel ids={k50Ids} mappings={k50Mappings} users={users} unavailable={k50Unavailable} />
          <div className="attendance-summary"><div className="attendance-summary-main"><span className="summary-icon"><CalendarDays size={19} /></span><div><b>{monthLabel(selectedMonth)}</b><small>Monthly attendance overview</small></div></div><label className="month-picker"><CalendarDays size={15} /><input type="month" aria-label="Choose attendance month" value={selectedMonth} onChange={(e) => changeMonth(e.target.value)} /></label><div className="summary-divider"/><div className="summary-stat"><span>{activeUsers.length}</span><small>Active members</small></div><div className="summary-stat"><span>{attendancePagePresentCount}<small className="muted-total"> / {activeUsers.length}</small></span><small>Present on selected day</small></div></div>
          <div className="attendance-layout"><section className="panel calendar-panel"><div className="panel-heading"><div><span className="section-kicker">MONTH AT A GLANCE</span><h2>{monthLabel(selectedMonth)}</h2></div><div className="calendar-nav"><button className="mini-icon-button" aria-label="Previous month" onClick={() => changeMonth(moveMonth(selectedMonth, -1))}><ArrowLeft size={15} /></button><button className="mini-icon-button" aria-label="Next month" onClick={() => changeMonth(moveMonth(selectedMonth, 1))}><ArrowRight size={15} /></button></div></div>
            <CalendarGrid selectedMonth={selectedMonth} selectedDate={selectedDate} monthDays={monthDays} users={users} attendance={k50View.attendance} onSelect={setSelectedDate} />
            <div className="calendar-legend"><span><i className="legend-dot present-dot" /> Attendance recorded</span><span><i className="legend-dot selected-dot" /> Selected day</span></div>
          </section><section className="panel roster-panel"><div className="panel-heading roster-heading"><div><span className="section-kicker">DAILY ROSTER</span><h2>{shortDate(selectedDate, { weekday: 'short', month: 'short', day: 'numeric' })}</h2></div><button className="button button-soft button-small" onClick={markAllPresent} disabled={!activeUsers.length || isMonthlyAttendanceLocked(selectedDate)}><Check size={14} /> All present</button></div>{isMonthlyAttendanceLocked(selectedDate) && <div className="settings-footnote attendance-lock-note"><ShieldCheck size={15} /><span>Attendance for this month is locked.</span></div>}<MemberAttendance users={filteredUsers} allUsers={activeUsers} statuses={attendancePageDay} onSetStatus={setStatus} locked={isMonthlyAttendanceLocked(selectedDate)} emptyAction={() => openUserModal()} /></section></div>
          <section className="panel ledger-panel attendance-people-panel"><div className="panel-heading ledger-heading"><div><span className="section-kicker">PER PERSON</span><h2>{monthLabel(selectedMonth)} summary</h2></div><span className="settings-count">{activeUsers.length} active</span></div><div className="table-scroll"><table><thead><tr><th>TEAM MEMBER</th><th>PRESENT</th><th>LEAVE</th><th>SHORT LEAVE</th><th>WFH</th><th>ABSENT</th><th>LEAVE REMAINING</th></tr></thead><tbody>{activeUsers.map((member, index) => {
            const records = selectedMonthRecords.filter((record) => record.userId === member.id);
            const count = (status) => records.filter((record) => record.status === status).length;
            return <tr key={member.id}><td><span className="person-cell"><Avatar name={member.name} index={index} small /><span><b>{member.name}</b><small>{member.role}</small></span></span></td><td>{count('present')}</td><td>{count('leave')}</td><td>{count('short leave')}</td><td>{count('wfh')}</td><td>{count('absent')}</td><td><b>{leaveRemaining(member.id, selectedMonth.slice(0, 4))} / {leaveTotal(member.id, selectedMonth.slice(0, 4))}</b></td></tr>;
          })}</tbody></table></div></section>
          <section className="panel export-note"><span className="export-note-icon"><Download size={17} /></span><div><b>Take your records with you</b><p>Excel export includes daily details and per-person totals for {monthLabel(selectedMonth)}. Arrival times are recorded under Off time & breaks.</p></div><div className="export-note-actions"><button className="button button-quiet button-small" onClick={() => printReport(`attendance-${selectedMonth}`)}><Printer size={14} /> PDF</button><button className="button button-primary button-small" onClick={exportAttendance}><Download size={14} /> Excel</button></div></section>
        </>}

        {activeTab === 'office-cash' && <>
          <div className="welcome-row page-title-row"><div><div className="eyebrow">BASEGRID · OFFICE CASH</div><h1>Office boy cash ledger</h1><p className="page-subtitle">Track cash held, every addition, and each deduction with its reason.</p></div><div className="title-actions"><MonthNavigator month={recordsMonth} onChange={setRecordsMonth} /><button className="button button-primary" onClick={openCashModal}><Plus size={16} /> Add cash record</button></div></div>
          <div className="stats-grid dues-stats"><StatCard label="Cash held by month end" value={money(cashBalance)} note={`Running balance through ${monthLabel(recordsMonth)}`} icon={Wallet} tone="green" /><StatCard label="Total added" value={money(cashAdded)} note={`${monthLabel(recordsMonth)} additions`} icon={ArrowUpRight} tone="blue" /><StatCard label="Total deducted" value={money(cashDeducted)} note={`${monthLabel(recordsMonth)} spending`} icon={CreditCard} tone="amber" /><StatCard label="Transactions" value={monthCashEntries.length} note={`${monthLabel(recordsMonth)} cash records`} icon={ClipboardList} tone="violet" /></div>
          <section className="panel ledger-panel"><div className="panel-heading ledger-heading"><div><span className="section-kicker">CASH HISTORY</span><h2>Opening balance, additions & deductions</h2></div>{!cashEntries.some((entry) => entry.type === 'opening') && <button className="button button-quiet button-small" onClick={() => setModal('cash-opening')}><Plus size={15} /> Set opening balance</button>}</div>
            {monthCashEntries.length ? <div className="table-scroll"><table><thead><tr><th>DATE</th><th>TYPE</th><th>REASON / DETAILS</th><th>AMOUNT</th><th>BALANCE</th><th>ACTIONS</th></tr></thead><tbody>{cashLedgerRows.map(({ entry, balance }) => <tr key={entry.id}><td>{shortDate(entry.date || entry.createdAt)}</td><td><span className={`status-pill ${entry.type === 'deduction' ? 'status-unpaid' : 'status-paid'}`}>{entry.type === 'opening' ? 'Opening balance' : entry.type === 'deduction' ? 'Deduction' : 'Addition'}</span></td><td>{entry.reason}</td><td className="amount-cell">{entry.type === 'deduction' ? '− ' : '+ '}{money(entry.amount)}</td><td className="amount-cell">{money(balance)}</td><td className="row-actions">{entry.type === 'opening' ? <span className="device-note">Opening balance</span> : <button className="row-menu" title={`Switch to ${entry.type === 'deduction' ? 'addition' : 'deduction'}`} aria-label={`Switch ${entry.reason} to ${entry.type === 'deduction' ? 'addition' : 'deduction'}`} onClick={() => toggleCashEntryType(entry)}><ArrowLeftRight size={14} /></button>}</td></tr>)}</tbody></table></div> : <EmptyState icon={Wallet} title={`No office cash in ${monthLabel(recordsMonth)}`} description="Choose another month or add a cash record for this month." action={<button className="button button-primary button-small" onClick={openCashModal}><Plus size={15} /> Add cash record</button>} />}
            <div className="ledger-footer"><span>{monthCashEntries.length} cash records · {monthLabel(recordsMonth)}</span><span>Balance carries forward from earlier months.</span></div></section>
        </>}

        {activeTab === 'off-time' && <>
          <div className="welcome-row page-title-row"><div><div className="eyebrow">TEAM MANAGEMENT · DAILY TIMING</div><h1>Arrival, departure & breaks</h1><p className="page-subtitle">Log each present member’s arrival, departure, and break periods. Net hours subtract recorded breaks.</p></div><div className="title-actions"><label className="field off-time-date"><span>Work date</span><input type="date" value={offTimeDate} onChange={(event) => { if (event.target.value) setOffTimeDate(event.target.value); }} /></label><button className="button button-quiet" onClick={() => printReport(`weekly-timesheet-${offTimeWeekStart}`)}><Printer size={16} /> Weekly timesheet PDF</button><button className="button button-quiet" onClick={exportWeeklyTimesheet}><Download size={16} /> Weekly Excel</button></div></div>
          <K50SyncNote lastSynced={k50LastSynced} unavailable={k50Unavailable} />
          <K50PunchDates days={punchDays} unavailable={k50Unavailable} selected={offTimeDate} onSelect={setOffTimeDate} />
          <div className="stats-grid dues-stats"><StatCard label="Eligible members" value={offTimeEligibleUsers.length} note="Present or short leave for selected date" icon={Users} tone="green" /><StatCard label="Arrival recorded" value={selectedDayOffTimes.filter((record) => record.arrivalTime).length} note={`For ${shortDate(offTimeDate, { month: 'short', day: 'numeric' })}`} icon={Clock3} tone="blue" /><StatCard label="Departure recorded" value={selectedDayOffTimes.filter((record) => record.departureTime).length} note="Eligible members with a time" icon={LogOut} tone="violet" /><StatCard label="Breaks logged" value={selectedDayOffTimes.reduce((total, record) => total + (record.breaks?.length || 0), 0)} note="Break periods for selected date" icon={Coffee} tone="amber" /></div>
          <section className="panel ledger-panel"><div className="panel-heading ledger-heading"><div><span className="section-kicker">TEAM TIMINGS</span><h2>{shortDate(offTimeDate, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</h2></div></div>
            {offTimeDateLocked && <div className="settings-footnote attendance-lock-note"><ShieldCheck size={15} /><span>This month is closed. Arrival, departure, and break records are read only.</span></div>}
            {offTimeEligibleUsers.length ? <div className="table-scroll"><table><thead><tr><th>TEAM MEMBER</th><th>ARRIVAL</th><th>DEPARTURE</th><th>BREAK DETAILS</th><th>NET HOURS</th><th>ACTIONS</th></tr></thead><tbody>{offTimeEligibleUsers.map((member, index) => { const record = selectedDayOffTimes.find((item) => item.userId === member.id); const breakText = breakDetails(record) || 'No breaks recorded'; return <tr key={member.id}><td><span className="person-cell"><Avatar name={member.name} index={index} small /><span><b>{member.name}</b><small>{member.role} · {attendanceStatusLabel(attendanceStatus(offTimeAttendance[member.id]))}{member.active === false ? ' · Former member' : ''}</small></span></span></td><td>{record?.arrivalTime || 'Not recorded'}</td><td>{departureDisplay(record) || 'Not recorded'}</td><td className="off-time-breaks">{breakText}</td><td className="amount-cell">{record?.arrivalTime && record?.departureTime ? formatHours(workedMinutes(record)) : '—'}{record?.needsReview && <small className="k50-review">Needs review</small>}</td><td>{offTimeDateLocked ? <span className="status-pill status-unpaid"><ShieldCheck size={13} /> Locked</span> : <button className="button button-quiet button-small" onClick={() => openOffTimeModal(member, record || null)}><Pencil size={13} /> {record ? 'Edit times' : 'Add times'}</button>}</td></tr>; })}</tbody></table></div> : <EmptyState icon={Users} title="No eligible members for this date" description="Only members marked Present or Short Leave can add arrival, departure, and break details; WFH, leave, and absent members are not listed." action={<button className="button button-primary button-small" onClick={() => { setSelectedDate(offTimeDate); setActiveTab('attendance'); }}><CalendarDays size={15} /> Go to attendance</button>} />}
            <div className="ledger-footer"><span>Selected day: {shortDate(offTimeDate)}</span><span>Net hours = arrival to departure, less all break periods.</span></div></section>
          <HoursSummaryPanel mode={hoursMode} onMode={setHoursMode} memberId={hoursMember} onMember={setHoursMember}
            members={offTimeSummaryUsers} rows={visibleHoursSummary} period={selectedHoursPeriod}
            selectedMember={selectedHoursMember} details={memberHoursDetails}
            onMove={(delta) => setOffTimeDate(hoursMode === 'week' ? dateOffset(offTimeDate, delta * 7)
              : moveMonth(offTimeMonth, delta * ({ month: 1, quarter: 3, 'half-year': 6, year: 12 }[hoursMode] || 1)) + '-01')} />
        </>}

        {activeTab === 'leaves' && <>
          <div className="welcome-row page-title-row"><div><div className="eyebrow">TEAM MANAGEMENT · TIME OFF</div><h1>Leave requests</h1><p className="page-subtitle">Track team leave dates, reasons, and the three required approvals.</p></div><div className="title-actions"><MonthNavigator month={recordsMonth} onChange={setRecordsMonth} /><button className="button button-primary" disabled={!activeUsers.length} onClick={() => { setEditingLeave(null); setModal('leave'); }}><Plus size={16} /> Add leave request</button></div></div>
          <div className="stats-grid dues-stats"><StatCard label="Leave requests" value={monthLeaves.length} note={`Overlapping ${monthLabel(recordsMonth)}`} icon={CalendarDays} tone="blue" /><StatCard label="Awaiting approval" value={monthLeaves.filter((leave) => !leave.approvals?.teamLead || !leave.approvals?.itLead || !leave.approvals?.ceo).length} note="At least one approval pending" icon={Clock3} tone="amber" /><StatCard label="Fully approved" value={monthLeaves.filter((leave) => leave.approvals?.teamLead && leave.approvals?.itLead && leave.approvals?.ceo).length} note="All three approvals complete" icon={CheckCheck} tone="green" /><StatCard label="On leave today" value={activeUsers.filter((member) => attendanceStatus(k50View.attendance[k50Today]?.[member.id]) === 'leave').length} note={shortDate(today(), { month: 'short', day: 'numeric' })} icon={Users} tone="violet" /></div>
          <section className="panel ledger-panel"><div className="panel-heading ledger-heading"><div><span className="section-kicker">LEAVE REGISTER</span><h2>{monthLabel(recordsMonth)} · leave history</h2></div><button className="button button-primary button-small" disabled={!activeUsers.length} onClick={() => { setEditingLeave(null); setModal('leave'); }}><Plus size={15} /> Add leave request</button></div>
            {monthLeaves.length ? <div className="table-scroll"><table><thead><tr><th>LEAVE DATES</th><th>TEAM MEMBER</th><th>TYPE</th><th>REASON</th><th>TEAM LEAD</th><th>IT LEAD</th><th>CEO</th><th>ACTIONS</th></tr></thead><tbody>{[...monthLeaves].sort((a, b) => (b.startDate || '').localeCompare(a.startDate || '')).map((leave, index) => { const member = users.find((user) => user.id === leave.userId); return <tr key={leave.id}><td>{leave.startDate === leave.endDate ? shortDate(leave.startDate) : `${shortDate(leave.startDate)} – ${shortDate(leave.endDate)}`}</td><td><span className="person-cell"><Avatar name={member?.name || '?'} index={index} small /><span><b>{member?.name || 'Removed member'}</b><small>{member?.role || 'Archived profile'}</small></span></span></td><td>{leave.type === 'sick' ? 'Sick' : leave.type === 'casual' ? 'Casual' : 'Unspecified'}</td><td className="leave-reason-cell">{leave.reason}</td>{[['teamLead', 'Team Lead'], ['itLead', 'IT Lead'], ['ceo', 'CEO']].map(([key, label]) => <td key={key}><label className="leave-approval"><input type="checkbox" aria-label={`${label} approval for ${member?.name || 'leave request'}`} checked={Boolean(leave.approvals?.[key])} onChange={() => updateLeaveApproval(leave, key)} /><span className={leave.approvals?.[key] ? 'approval-done' : ''}>{leave.approvals?.[key] ? 'Approved' : 'Pending'}</span></label></td>)}<td className="row-actions"><button className="row-menu" title="Edit leave request" aria-label="Edit leave request" onClick={() => { setEditingLeave(leave); setModal('leave'); }}><Pencil size={14} /></button><button className="row-menu" title="Remove leave request" aria-label="Remove leave request" onClick={() => removeLeave(leave)}><X size={15} /></button></td></tr>; })}</tbody></table></div> : <EmptyState icon={CalendarDays} title={`No leave requests in ${monthLabel(recordsMonth)}`} description="Add a team member’s leave dates and reason, then track Team Lead, IT Lead, and CEO approval here." action={<button className="button button-primary button-small" disabled={!activeUsers.length} onClick={() => { setEditingLeave(null); setModal('leave'); }}><Plus size={15} /> Add leave request</button>} />}
            {monthLeaves.length > 0 && <div className="ledger-footer"><span>{monthLeaves.length} leave {monthLeaves.length === 1 ? 'request' : 'requests'} · {monthLabel(recordsMonth)}</span><span>Approvals save as soon as they are checked.</span></div>}</section>
          <section className="panel ledger-panel attendance-people-panel"><div className="panel-heading ledger-heading"><div><span className="section-kicker">ANNUAL LEAVE</span><h2>{recordsMonth.slice(0, 4)} · remaining leave</h2></div><span className="settings-count">{ANNUAL_LEAVE_TOTAL} days per year</span></div>
            <div className="table-scroll"><table><thead><tr><th>TEAM MEMBER</th><th>LEAVE REMAINING</th><th>REWARD DAYS</th><th>ACTIONS</th></tr></thead><tbody>{activeUsers.map((member) => { const year = recordsMonth.slice(0, 4); return <tr key={member.id}><td>{member.name}</td><td className="amount-cell">{leaveRemaining(member.id, year)} / {leaveTotal(member.id, year)}</td><td>{leaveBonus(member, year)}</td><td><button className="button button-quiet button-small" onClick={() => openLeaveAdjustment(member, year)}><Pencil size={13} /> Adjust leave</button></td></tr>; })}</tbody></table></div>
            <div className="ledger-footer"><span>From 4 Jan 2027, completed Monday–Friday dates without attendance use leave until the allowance is exhausted. Approved requests reserve weekdays.</span><span>Annual allocation · 10 sick + 20 casual</span></div>
          </section>
        </>}

        {activeTab === 'dues' && <>
          <div className="welcome-row page-title-row"><div><div className="eyebrow">TEAM MANAGEMENT</div><h1>Dues & payments</h1><p className="page-subtitle">Keep an easy record of balances owed by your team.</p></div><div className="title-actions"><MonthNavigator month={recordsMonth} onChange={setRecordsMonth} /><button className="button button-quiet" onClick={() => printReport('dues-summary')}><Printer size={16} /> Save as PDF</button><button className="button button-quiet" onClick={printDuesInvoices}><Printer size={16} /> Dues invoice PDF</button><button className="button button-primary" onClick={exportDues}><Download size={16} /> Export Excel</button></div></div>
          <div className="stats-grid dues-stats"><StatCard label={selectedDuesPerson ? `Owed by ${selectedDuesPerson.name}` : 'Total outstanding'} value={money(scopedOutstandingTotal)} note={`Unpaid in ${monthLabel(recordsMonth)}`} icon={Wallet} tone="amber" /><StatCard label="People with a balance" value={scopedMembersWithDues} note={selectedDuesPerson ? 'Filtered member' : 'Team members with unpaid dues'} icon={Users} tone="blue" /><StatCard label="Open records" value={scopedOutstanding.length} note={`${monthLabel(recordsMonth)} unpaid items`} icon={Clock3} tone="violet" /><StatCard label="Paid records" value={scopedPaid.length} note={`Paid total ${money(scopedPaidTotal)}`} icon={CheckCheck} tone="green" /></div>
          <section className="panel ledger-panel"><div className="panel-heading ledger-heading"><div><span className="section-kicker">PAYMENT LEDGER</span><h2>{selectedDuesPerson ? `${selectedDuesPerson.name}’s dues` : 'All dues'}</h2></div><div className="ledger-actions"><label className="member-filter"><Users size={14} /><select aria-label="Filter dues by member" value={effectiveDuesMember} onChange={(e) => setDuesMemberFilter(e.target.value)}><option value="all">All members</option>{users.map((user) => <option key={user.id} value={user.id}>{user.name}{user.active === false ? ' (removed)' : ''}</option>)}</select></label><label className="search-box"><Search size={15} /><input placeholder="Search members" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} /></label><button className="button button-primary button-small" onClick={() => activeUsers.length ? openDueModal() : openUserModal()}><Plus size={15} /> Add a due</button></div></div>
            {visibleDues.length ? <div className="table-scroll"><table><thead><tr><th>TEAM MEMBER</th><th>DESCRIPTION</th><th>AMOUNT DATE</th><th>AMOUNT</th><th>STATUS</th><th></th></tr></thead><tbody>{visibleDues.map((due, i) => {
              const user = users.find((person) => person.id === due.userId);
              return <tr key={due.id}><td><span className="person-cell"><Avatar name={user?.name || '?'} index={i} small /><span><b>{user?.name || 'Removed member'}</b><small>{user ? `${user.role}${user.active === false ? ' · Removed' : ''}` : 'Archived profile'}</small></span></span></td><td>{due.description}</td><td>{shortDate(due.amountDate || due.dueDate || due.createdAt)}</td><td className="amount-cell">{money(due.amount)}</td><td><button className={`status-pill ${due.status === 'paid' ? 'status-paid' : 'status-unpaid'}`} onClick={() => { setDues((list) => list.map((item) => item.id === due.id ? { ...item, status: item.status === 'paid' ? 'unpaid' : 'paid', paidAt: item.status === 'unpaid' ? today() : null } : item)); }}>{due.status === 'paid' ? <><Check size={13} /> Paid</> : <><span className="status-dot" /> Unpaid</>}</button></td><td className="row-actions"><button className="row-menu" title="Edit due" aria-label={`Edit due for ${user?.name || 'removed member'}`} onClick={() => openDueModal(due)}><Pencil size={14} /></button><button className="row-menu" title="Remove due" aria-label="Remove due" onClick={() => setDues((list) => list.filter((item) => item.id !== due.id))}><X size={15} /></button></td></tr>;
            })}</tbody></table></div> : <EmptyState icon={Wallet} title={`No dues in ${monthLabel(recordsMonth)}`} description={effectiveDuesMember === 'all' ? 'Add an amount owed to start this month’s payment ledger.' : 'This member has no dues in the selected month matching the current search.'} action={<button className="button button-primary button-small" disabled={!activeUsers.length} onClick={() => activeUsers.length ? openDueModal() : openUserModal()}><Plus size={15} /> {activeUsers.length ? 'Add a due' : 'Add your first member'}</button>} />}
            {scopedDues.length > 0 && <div className="ledger-footer"><span>{monthLabel(recordsMonth)} · showing {visibleDues.length} of {scopedDues.length} records{selectedDuesPerson ? ` · ${selectedDuesPerson.name}` : ''}</span><span>Click status to update payment · Use pencil to edit</span></div>}</section>
        </>}

        {activeTab === 'expenses' && <>
          <div className="welcome-row page-title-row"><div><div className="eyebrow">BASEGRID · ACCOUNTS</div><h1>Other bills & expenses</h1><p className="page-subtitle">Record company bills, supplies, travel, and other spending.</p></div><div className="title-actions"><MonthNavigator month={recordsMonth} onChange={setRecordsMonth} /><button className="button button-quiet" onClick={() => printReport('other-bills-expenses')}><Printer size={16} /> Save as PDF</button><button className="button button-quiet" onClick={exportExpenses}><Download size={16} /> Export Excel</button><button className="button button-primary" onClick={() => openExpenseModal()}><Plus size={16} /> Add expense</button></div></div>
          <div className="stats-grid dues-stats"><StatCard label="Total expenses" value={money(expenseTotal)} note={`Recorded in ${monthLabel(recordsMonth)}`} icon={Banknote} tone="amber" /><StatCard label="Expense records" value={monthExpenses.length} note={`${monthLabel(recordsMonth)} records`} icon={CreditCard} tone="blue" /><StatCard label="Selected month" value={money(expenseTotal)} note={`${monthLabel(recordsMonth)} spending`} icon={CalendarDays} tone="violet" /><StatCard label="Categories" value={new Set(monthExpenses.map((item) => item.category)).size} note="Types of business spending" icon={Wallet} tone="green" /></div>
          <section className="panel ledger-panel"><div className="panel-heading ledger-heading"><div><span className="section-kicker">BILLS & EXPENSES</span><h2>Expense register</h2></div><div className="ledger-actions"><label className="search-box"><Search size={15} /><input placeholder="Search expense details" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} /></label><button className="button button-primary button-small" onClick={() => openExpenseModal()}><Plus size={15} /> Add expense</button></div></div>
            {monthExpenses.length ? <div className="table-scroll"><table><thead><tr><th>AMOUNT DATE</th><th>DETAILS</th><th>CATEGORY</th><th>AMOUNT</th><th>ACTIONS</th></tr></thead><tbody>{visibleExpenses.map((expense) => { const locked = isPreviousWeekLocked(recordDateOf(expense.amountDate || expense.createdAt)); return <tr key={expense.id}><td>{shortDate(expense.amountDate || expense.createdAt)}</td><td className="expense-details-cell">{expense.details}</td><td><span className="category-chip">{expense.category}</span></td><td className="amount-cell">{money(expense.amount)}</td><td className="row-actions">{locked ? <span className="status-pill status-unpaid"><ShieldCheck size={13} /> Week locked</span> : <><button className="row-menu" title="Edit expense" aria-label={`Edit ${expense.details}`} onClick={() => openExpenseModal(expense)}><Pencil size={14} /></button><button className="row-menu" title="Remove expense" aria-label={`Remove ${expense.details}`} onClick={() => removeExpense(expense)}><X size={15} /></button></>}</td></tr>; })}</tbody></table></div> : <EmptyState icon={Banknote} title={`No bills or expenses in ${monthLabel(recordsMonth)}`} description="Choose another month or add an expense for this month." action={<button className="button button-primary button-small" onClick={() => openExpenseModal()}><Plus size={15} /> Add expense</button>} />}
            {monthExpenses.length > 0 && <div className="ledger-footer"><span>{monthLabel(recordsMonth)} · showing {visibleExpenses.length} of {monthExpenses.length} records</span><span>Previous weeks are locked · current week can still be edited</span></div>}</section>
        </>}

        {activeTab === 'it-equipment' && <>
          <div className="welcome-row page-title-row"><div><div className="eyebrow">ASSET REGISTER</div><h1>IT Equipment</h1><p className="page-subtitle">Track available and in-use gear, from cables to computers.</p></div><div className="title-actions"><button className="button button-quiet" onClick={() => printReport('it-equipment')}><Printer size={16} /> Save as PDF</button><button className="button button-quiet" onClick={exportEquipment}><Download size={16} /> Export Excel</button><button className="button button-primary" onClick={() => openEquipmentModal()}><Plus size={16} /> Add equipment</button></div></div>
          <div className="stats-grid dues-stats equipment-stats"><StatCard label="Total quantity" value={equipmentTotal} note={`${equipment.length} equipment records`} icon={Boxes} tone="green" /><StatCard label="Available" value={availableEquipment} note="Ready to be assigned" icon={CheckCheck} tone="blue" /><StatCard label="In use" value={inUseEquipment} note="Currently assigned or deployed" icon={Laptop} tone="violet" /><StatCard label="Categories" value={new Set(equipment.map((item) => item.category)).size} note="Item types in this register" icon={Wallet} tone="amber" /></div>
          <section className="panel ledger-panel equipment-panel"><div className="panel-heading ledger-heading"><div><span className="section-kicker">COMPANY ASSETS</span><h2>IT equipment register</h2></div><div className="ledger-actions"><label className="member-filter equipment-status-filter"><select aria-label="Filter IT equipment by status" value={equipmentStatusFilter} onChange={(event) => setEquipmentStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="in-use">In use</option><option value="available">Available</option></select></label><label className="search-box"><Search size={15} /><input placeholder="Search equipment, model, assignee" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} /></label><button className="button button-primary button-small" onClick={() => openEquipmentModal()}><Plus size={15} /> Add equipment</button></div></div>
            {filteredEquipment.length ? <div className="table-scroll"><table><thead><tr><th>EQUIPMENT</th><th>DETAILS / MODEL</th><th>QUANTITY</th><th>STATUS</th><th>ASSIGNED TO</th><th>SERIAL / TAG</th><th>NOTES</th><th>ACTIONS</th></tr></thead><tbody>{filteredEquipment.map((item) => <tr key={item.id}><td><span className="equipment-name-cell"><b>{item.name}</b><span className="category-chip">{item.category}</span></span></td><td>{item.details || '—'}</td><td className="equipment-quantity">{item.quantity}</td><td><span className={`equipment-state ${item.status === 'in-use' ? 'equipment-in-use' : 'equipment-available'}`}><i />{item.status === 'in-use' ? 'In use' : 'Available'}</span></td><td>{item.assignedTo || '—'}</td><td>{item.serial || '—'}</td><td className="equipment-notes-cell">{item.notes || '—'}</td><td className="row-actions"><button className="row-menu" title="Edit equipment" aria-label={`Edit ${item.name}`} onClick={() => openEquipmentModal(item)}><Pencil size={14} /></button><button className="row-menu" title="Remove equipment" aria-label={`Remove ${item.name}`} onClick={() => removeEquipment(item)}><X size={15} /></button></td></tr>)}</tbody></table></div> : <EmptyState icon={Boxes} title={equipmentStatusFilter !== 'all' ? `No ${equipmentStatusFilter === 'in-use' ? 'in-use' : 'available'} equipment${searchTerm ? ' matches' : ''}` : searchTerm ? 'No matching equipment' : 'No IT equipment yet'} description={searchTerm ? 'Try another equipment name, category, or assignee.' : 'Add laptops, screens, cables, phones, and other company gear here.'} action={!searchTerm && equipmentStatusFilter === 'all' && <button className="button button-primary button-small" onClick={() => openEquipmentModal()}><Plus size={15} /> Add equipment</button>} />}
            {equipment.length > 0 && <div className="ledger-footer"><span>{filteredEquipment.length} of {equipment.length} records · {equipmentTotal} total units</span><span>Edit a row to update its details or status</span></div>}</section>
        </>}

        {activeTab === 'office-equipment' && <>
          <div className="welcome-row page-title-row"><div><div className="eyebrow">WORKPLACE INVENTORY</div><h1>Office Equipment</h1><p className="page-subtitle">Keep track of furniture, kitchen items, and other shared office supplies.</p></div><div className="title-actions"><button className="button button-quiet" onClick={() => printReport('office-equipment')}><Printer size={16} /> Save as PDF</button><button className="button button-quiet" onClick={exportOfficeEquipment}><Download size={16} /> Export Excel</button><button className="button button-primary" onClick={() => openOfficeEquipmentModal()}><Plus size={16} /> Add item</button></div></div>
          <div className="stats-grid dues-stats equipment-stats"><StatCard label="Total quantity" value={officeEquipmentTotal} note={`${officeEquipment.length} inventory records`} icon={Boxes} tone="green" /><StatCard label="Available" value={officeEquipment.filter((item) => item.status !== 'in-use').reduce((sum, item) => sum + Number(item.quantity || 0), 0)} note="Ready for use" icon={CheckCheck} tone="blue" /><StatCard label="In use" value={officeEquipment.filter((item) => item.status === 'in-use').reduce((sum, item) => sum + Number(item.quantity || 0), 0)} note="Currently in the office" icon={ClipboardList} tone="violet" /><StatCard label="Categories" value={officeEquipmentCategoriesCount} note="Item types in this register" icon={Wallet} tone="amber" /></div>
          <section className="panel ledger-panel equipment-panel"><div className="panel-heading ledger-heading"><div><span className="section-kicker">OFFICE INVENTORY</span><h2>Furniture & supplies register</h2></div><div className="ledger-actions"><label className="member-filter equipment-status-filter"><select aria-label="Filter office equipment by status" value={officeEquipmentStatusFilter} onChange={(event) => setOfficeEquipmentStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="in-use">In use</option><option value="available">Available</option></select></label><label className="search-box"><Search size={15} /><input placeholder="Search items, category, location" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} /></label><button className="button button-primary button-small" onClick={() => openOfficeEquipmentModal()}><Plus size={15} /> Add item</button></div></div>
            {filteredOfficeEquipment.length ? <div className="table-scroll"><table><thead><tr><th>ITEM</th><th>CATEGORY</th><th>DETAILS</th><th>QUANTITY</th><th>STATUS</th><th>LOCATION / ASSIGNED TO</th><th>ASSET TAG</th><th>NOTES</th><th>ACTIONS</th></tr></thead><tbody>{filteredOfficeEquipment.map((item) => <tr key={item.id}><td><b>{item.name}</b></td><td><span className="category-chip">{item.category}</span></td><td>{item.details || '—'}</td><td className="equipment-quantity">{item.quantity}</td><td><span className={`equipment-state ${item.status === 'in-use' ? 'equipment-in-use' : 'equipment-available'}`}><i />{item.status === 'in-use' ? 'In use' : 'Available'}</span></td><td>{item.assignedTo || '—'}</td><td>{item.serial || '—'}</td><td className="equipment-notes-cell">{item.notes || '—'}</td><td className="row-actions"><button className="row-menu" title="Edit office equipment" aria-label={`Edit ${item.name}`} onClick={() => openOfficeEquipmentModal(item)}><Pencil size={14} /></button><button className="row-menu" title="Remove office equipment" aria-label={`Remove ${item.name}`} onClick={() => removeOfficeEquipment(item)}><X size={15} /></button></td></tr>)}</tbody></table></div> : <EmptyState icon={Boxes} title={officeEquipmentStatusFilter !== 'all' ? `No ${officeEquipmentStatusFilter === 'in-use' ? 'in-use' : 'available'} office items${searchTerm ? ' match' : ''}` : searchTerm ? 'No matching items' : 'No office equipment yet'} description={searchTerm ? 'Try a different item, category, or location.' : 'Add chairs, tables, mugs, storage, and other shared office items.'} action={!searchTerm && officeEquipmentStatusFilter === 'all' && <button className="button button-primary button-small" onClick={() => openOfficeEquipmentModal()}><Plus size={15} /> Add office item</button>} />}
            {officeEquipment.length > 0 && <div className="ledger-footer"><span>{filteredOfficeEquipment.length} of {officeEquipment.length} records · {officeEquipmentTotal} total units</span><span>Edit a row to update details, location, or status</span></div>}</section>
        </>}

        {activeTab === 'demands' && <>
          <div className="welcome-row page-title-row"><div><div className="eyebrow">TEAM REQUESTS</div><h1>Demand requests</h1><p className="page-subtitle">Track what the team needs, approval decisions, and what has been given.</p></div><div className="title-actions"><MonthNavigator month={recordsMonth} onChange={setRecordsMonth} /><button className="button button-quiet" onClick={() => printReport('demand-requests')}><Printer size={16} /> Save as PDF</button><button className="button button-quiet" onClick={exportDemands}><Download size={16} /> Export Excel</button><button className="button button-primary" disabled={!activeUsers.length} onClick={() => openDemandModal()}><Plus size={16} /> Add a demand</button></div></div>
          <div className="stats-grid dues-stats demand-stats"><StatCard label="Total demands" value={monthDemands.length} note={`${monthLabel(recordsMonth)} requests`} icon={ClipboardList} tone="green" /><StatCard label="Approved" value={monthDemands.filter((item) => item.approvalStatus === 'approved').length} note="Approved requests" icon={CheckCheck} tone="blue" /><StatCard label="Not approved" value={monthDemands.filter((item) => item.approvalStatus !== 'approved').length} note="Awaiting or declined" icon={X} tone="amber" /><StatCard label="Given" value={monthDemands.filter((item) => item.fulfillmentStatus === 'given').length} note="Requests fulfilled" icon={Boxes} tone="violet" /></div>
          <section className="panel ledger-panel demand-panel"><div className="panel-heading ledger-heading"><div><span className="section-kicker">DEMAND REGISTER</span><h2>Team demands</h2></div><div className="ledger-actions"><label className="search-box"><Search size={15} /><input placeholder="Search demands or members" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} /></label><button className="button button-primary button-small" disabled={!activeUsers.length} onClick={() => openDemandModal()}><Plus size={15} /> Add a demand</button></div></div>
            {filteredDemands.length ? <div className="table-scroll"><table><thead><tr><th>REQUEST DATE</th><th>REQUESTED BY</th><th>DEMAND / ITEM</th><th>APPROVAL</th><th>FULFILMENT</th><th>ACTIONS</th></tr></thead><tbody>{filteredDemands.map((demand, index) => {
              const user = users.find((person) => person.id === demand.userId);
              const approval = demand.approvalStatus || 'not-approved';
              const fulfillment = demand.fulfillmentStatus || 'not-given';
              return <tr key={demand.id}><td>{shortDate(demand.requestedAt || demand.createdAt)}</td><td><span className="person-cell"><Avatar name={user?.name || '?'} index={index} small /><span><b>{user?.name || 'Removed member'}</b><small>{user?.role || 'Archived profile'}</small></span></span></td><td><span className="demand-item-cell"><b>{demand.title}</b><small>Quantity: {Number(demand.quantity) || 1}{demand.details ? ` · ${demand.details}` : ''}</small></span></td><td><div className="decision-group"><button className={`decision-button decision-yes ${approval === 'approved' ? 'decision-selected' : ''}`} aria-pressed={approval === 'approved'} onClick={() => updateDemandStatus(demand, 'approvalStatus', 'approved')}><Check size={13} /> Approved</button><button className={`decision-button decision-no ${approval === 'not-approved' ? 'decision-selected' : ''}`} aria-pressed={approval === 'not-approved'} onClick={() => updateDemandStatus(demand, 'approvalStatus', 'not-approved')}><X size={13} /> Not approved</button></div></td><td><div className="decision-group"><button className={`decision-button decision-yes ${fulfillment === 'given' ? 'decision-selected' : ''}`} aria-pressed={fulfillment === 'given'} onClick={() => updateDemandStatus(demand, 'fulfillmentStatus', 'given')}><Check size={13} /> Given</button><button className={`decision-button decision-no ${fulfillment === 'not-given' ? 'decision-selected' : ''}`} aria-pressed={fulfillment === 'not-given'} onClick={() => updateDemandStatus(demand, 'fulfillmentStatus', 'not-given')}><X size={13} /> Not given</button></div></td><td className="row-actions"><button className="row-menu" title="Edit demand" aria-label={`Edit ${demand.title}`} onClick={() => openDemandModal(demand)}><Pencil size={14} /></button><button className="row-menu" title="Remove demand" aria-label={`Remove ${demand.title}`} onClick={() => removeDemand(demand)}><X size={15} /></button></td></tr>;
            })}</tbody></table></div> : <EmptyState icon={ClipboardList} title={searchTerm ? 'No matching demands' : `No demands in ${monthLabel(recordsMonth)}`} description={searchTerm ? 'Try another demand or member name.' : 'Add a team member first, then record this month’s requests.'} action={!searchTerm && <button className="button button-primary button-small" onClick={() => activeUsers.length ? openDemandModal() : openUserModal()}><Plus size={15} /> {activeUsers.length ? 'Add a demand' : 'Add a member'}</button>} />}
            {monthDemands.length > 0 && <div className="ledger-footer"><span>{monthLabel(recordsMonth)} · {filteredDemands.length} of {monthDemands.length} requests</span><span>Choose approval and fulfilment status for each demand</span></div>}</section>
        </>}

        {activeTab === 'settings' && <>
          <div className="welcome-row page-title-row"><div><div className="eyebrow">BASEGRID</div><h1>Member settings</h1><p className="page-subtitle">Update member details or remove someone who has left.</p></div><button className="button button-primary" onClick={() => openUserModal()}><UserRoundPlus size={16} /> Add a member</button></div>
          <section className="panel member-settings-panel"><div className="panel-heading ledger-heading"><div><span className="section-kicker">TEAM MEMBERS</span><h2>Member list</h2></div><span className="settings-count">{activeUsers.length} active</span></div>
            {users.length ? <div className="table-scroll"><table><thead><tr><th>MEMBER</th><th>CONTACT</th><th>OUTSTANDING DUES</th><th>STATUS</th><th>ACTIONS</th></tr></thead><tbody>{users.map((user, index) => {
              const balance = dues.filter((due) => due.userId === user.id && due.status === 'unpaid').reduce((sum, due) => sum + Number(due.amount), 0);
              return <tr key={user.id}><td><span className="person-cell"><Avatar name={user.name} index={index} small /><span><b>{user.name}</b><small>{user.role}</small></span></span></td><td>{user.contact || '—'}</td><td className="amount-cell">{money(balance)}</td><td><span className={`member-state ${user.active === false ? 'member-inactive' : 'member-active'}`}><i />{user.active === false ? 'Removed' : 'Active'}</span></td><td><div className="member-actions"><button className="button button-quiet button-small" onClick={() => openUserModal(user)}><Pencil size={13} /> Edit</button>{user.active !== false && <button className="button button-danger button-small" onClick={() => removeMember(user)}><X size={13} /> Remove member</button>}</div></td></tr>;
            })}</tbody></table></div> : <EmptyState icon={Users} title="No members yet" description="Add your first member to start tracking the team." action={<button className="button button-primary button-small" onClick={() => openUserModal()}><Plus size={15} /> Add a member</button>} />}
            <div className="settings-footnote"><ShieldCheck size={15} /><span>Removing someone hides them from new attendance and laptop lists. Their existing attendance and dues history stays saved.</span></div>
          </section>
          <section className="panel export-panel"><div className="panel-heading"><div><span className="section-kicker">COMPANY REPORT</span><h2>Download all website data</h2></div><span className="export-note-icon"><Download size={17} /></span></div><p className="export-description">One Excel workbook with a summary, members, attendance, member dues, other bills/expenses, demands, laptop register, and equipment registers.</p><div className="export-controls"><label className="field"><span>Time period</span><select value={exportRangeType} onChange={(e) => setExportRangeType(e.target.value)}><option value="overall">Overall · all dates</option><option value="month">Choose a month</option><option value="week">Choose a week</option></select></label>{exportRangeType === 'month' && <label className="field"><span>Month</span><input type="month" value={exportMonth} onChange={(e) => setExportMonth(e.target.value)} /></label>}{exportRangeType === 'week' && <label className="field"><span>Any day in the week</span><input type="date" value={exportWeekDate} onChange={(e) => setExportWeekDate(e.target.value)} /></label>}<div className="export-range-caption">Selected: {getReportRange(exportRangeType, exportMonth, exportWeekDate).label}</div><button className="button button-primary" onClick={exportAllData}><Download size={16} /> Download full Excel workbook</button></div><div className="settings-footnote"><CalendarDays size={15} /><span>Month and week selections filter dated attendance, dues, expenses, and demand requests. Member profiles, the current laptop register, IT equipment, and office equipment are included as snapshots.</span></div></section>
        </>}

        {activeTab === 'laptops' && <>
          <div className="welcome-row page-title-row"><div><div className="eyebrow">EQUIPMENT</div><h1>Laptop register</h1><p className="page-subtitle">A quick view of which team members have a laptop.</p></div><button className="button button-quiet" onClick={() => printReport('laptop-register')}><Printer size={16} /> Save as PDF</button></div>
          <div className="laptop-hero"><div className="laptop-hero-art"><div className="laptop-illustration"><Laptop size={30} strokeWidth={1.5} /></div><div className="laptop-hero-copy"><span className="section-kicker">EQUIPMENT CHECK</span><h2>{outCount === 0 ? 'Every laptop is accounted for.' : `${outCount} ${outCount === 1 ? 'laptop is' : 'laptops are'} currently out.`}</h2><p>Update a team member's status as devices move in and out.</p></div></div><div className="laptop-hero-stat"><span className="laptop-stat-number">{activeUsers.length}</span><span>Tracked devices</span><div className="laptop-progress"><i style={{ width: `${activeUsers.length ? ((activeUsers.length - outCount) / activeUsers.length) * 100 : 0}%` }} /></div><small>{activeUsers.length - outCount} in <span>·</span> {outCount} out</small></div></div>
          <section className="panel laptop-panel"><div className="panel-heading ledger-heading"><div><span className="section-kicker">DEVICE ASSIGNMENTS</span><h2>Team equipment</h2></div><div className="ledger-actions"><label className="search-box"><Search size={15} /><input placeholder="Search members" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} /></label><button className="button button-primary button-small" onClick={() => openUserModal()}><Plus size={15} /> Add a member</button></div></div>
            {activeUsers.length ? <div className="table-scroll"><table><thead><tr><th>TEAM MEMBER</th><th>DEVICE</th><th>LAST UPDATED</th><th>STATUS</th><th></th></tr></thead><tbody>{filteredUsers.map((user, i) => {
              const isOut = laptops[user.id] === 'out';
              return <tr key={user.id}><td><span className="person-cell"><Avatar name={user.name} index={i} small /><span><b>{user.name}</b><small>{user.role}</small></span></span></td><td><span className="device-cell"><span className="device-icon"><Laptop size={16} /></span> Laptop</span></td><td>{laptops[`${user.id}:updated`] ? shortDate(laptops[`${user.id}:updated`]) : 'Not updated'}</td><td><button className={`laptop-toggle ${isOut ? 'toggle-out' : 'toggle-in'}`} onClick={() => setLaptops((state) => ({ ...state, [user.id]: isOut ? 'in' : 'out', [`${user.id}:updated`]: today() }))}><i />{isOut ? 'Out' : 'In'}</button></td><td><span className="device-note">Tap status to update</span></td></tr>;
            })}</tbody></table></div> : <EmptyState icon={Laptop} title="Your equipment list is ready" description="Add your team members, then track their laptop status here." action={<button className="button button-primary button-small" onClick={() => openUserModal()}><Plus size={15} /> Add a member</button>} />}
            {activeUsers.length > 0 && <div className="ledger-footer"><span>{filteredUsers.length} {filteredUsers.length === 1 ? 'team member' : 'team members'}</span><span>Status is shared with the workspace</span></div>}</section>
        </>}
      </div>
    </main>
    {printMode && <PrintSheet activeTab={duesInvoicePrint ? 'dues-invoices' : activeTab} selectedMonth={selectedMonth} selectedRecordsMonth={recordsMonth} users={users} attendance={['attendance', 'off-time'].includes(activeTab) ? k50View.attendance : attendance} dues={dues} expenses={expenses} laptops={laptops} equipment={equipment} officeEquipment={officeEquipment} demands={demands} offTimes={k50View.offTimes} weekStart={offTimeWeekStart} weekEnd={offTimeWeekEnd} hoursSummary={offTimeSummary} />}
    {modal === 'user' && <UserModal user={editingUser} onClose={closeModal} onSave={saveUser} />}
    {modal === 'due' && <DueModal users={users} due={editingDue} initialDate={defaultDateForMonth(recordsMonth)} onClose={closeModal} onSave={saveDue} />}
    {modal === 'expense' && <ExpenseModal expense={editingExpense} initialDate={defaultDateForMonth(recordsMonth)} onClose={closeModal} onSave={saveExpense} />}
    {modal === 'equipment' && <EquipmentModal item={editingEquipment} onClose={closeModal} onSave={saveEquipment} />}
    {modal === 'office-equipment' && <EquipmentModal item={editingOfficeEquipment} office onClose={closeModal} onSave={saveOfficeEquipment} />}
    {modal === 'demand' && <DemandModal demand={editingDemand} users={users} initialDate={defaultDateForMonth(recordsMonth)} onClose={closeModal} onSave={saveDemand} />}
    {(modal === 'cash' || modal === 'cash-opening') && <CashEntryModal initialType={modal === 'cash-opening' ? 'opening' : 'addition'} initialDate={defaultDateForMonth(cashContextMonth || recordsMonth)} selectedMonth={cashContextMonth} openingExists={cashEntries.some((entry) => entry.type === 'opening')} onClose={closeModal} onSave={saveCashEntry} />}
    {modal === 'offTime' && editingOffTime && <OffTimeModal user={editingOffTime.user} date={offTimeDate} record={editingOffTime.record} locked={offTimeDateLocked} onClose={closeModal} onSave={saveOffTime} />}
    {modal === 'leave' && <LeaveModal leave={editingLeave} users={users} initialDate={defaultDateForMonth(recordsMonth)} onClose={closeModal} onSave={saveLeave} />}
    {modal === 'leave-adjustment' && leaveAdjustment && users.find((member) => member.id === leaveAdjustment.memberId) &&
      <LeaveAdjustmentModal member={users.find((member) => member.id === leaveAdjustment.memberId)} year={leaveAdjustment.year} onClose={closeModal} onSave={saveLeaveAdjustment} />}
    {notice && <div className="toast"><span><Check size={14} /></span>{notice}</div>}
    <button className="mobile-add" aria-label={activeTab === 'office-cash' ? 'Add cash record' : activeTab === 'off-time' ? 'Add departure and break times' : activeTab === 'it-equipment' ? 'Add equipment' : activeTab === 'office-equipment' ? 'Add office equipment' : activeTab === 'demands' ? 'Add a demand' : activeTab === 'leaves' ? 'Add leave request' : 'Add a team member'} onClick={() => activeTab === 'office-cash' ? openCashModal() : activeTab === 'off-time' ? (activeUsers[0] ? openOffTimeModal(activeUsers[0]) : openUserModal()) : activeTab === 'it-equipment' ? openEquipmentModal() : activeTab === 'office-equipment' ? openOfficeEquipmentModal() : activeTab === 'demands' ? (activeUsers.length ? openDemandModal() : openUserModal()) : activeTab === 'leaves' ? (setEditingLeave(null), setModal('leave')) : openUserModal()}><Plus size={22} /></button>
  </div>;
}

function HoursSummaryPanel({ mode, onMode, memberId, onMember, members, rows, period, onMove, selectedMember, details }) {
  const periodNames = { week: 'Week', month: 'Month', quarter: 'Quarter', 'half-year': '6 months', year: 'Full year' };
  const periodTitle = mode === 'month' ? monthLabel(period.start.slice(0, 7))
    : mode === 'week' ? `${shortDate(period.start)} – ${shortDate(period.end)}`
      : mode === 'quarter' ? `Q${Math.ceil(Number(period.start.slice(5, 7)) / 3)} · ${period.start.slice(0, 4)}`
        : mode === 'half-year' ? `${period.start.slice(5, 7) === '01' ? 'Jan – Jun' : 'Jul – Dec'} · ${period.start.slice(0, 4)}`
          : period.start.slice(0, 4);
  return <section className="panel ledger-panel hours-summary-panel">
    <div className="panel-heading ledger-heading"><div><span className="section-kicker">HOURS SUMMARY · PER PERSON</span><h2>Working hours</h2></div>
      <label className="field hours-member-filter"><span>Team member</span><select value={memberId} onChange={(event) => onMember(event.target.value)}><option value="all">All members</option>{members.map((member) => <option key={member.id} value={member.id}>{member.name}{member.active === false ? ' (former)' : ''}</option>)}</select></label>
    </div>
    <div className="hours-period-controls">
      <div className="hours-mode" aria-label="Summary period">{Object.entries(periodNames).map(([key, label]) => <button key={key} type="button" aria-pressed={mode === key} onClick={() => onMode(key)}>{label}</button>)}</div>
      <div className="hours-period-nav"><button className="mini-icon-button" aria-label={`Previous ${periodNames[mode]}`} onClick={() => onMove(-1)}><ArrowLeft size={15} /></button><b>{periodTitle}</b><button className="mini-icon-button" aria-label={`Next ${periodNames[mode]}`} onClick={() => onMove(1)}><ArrowRight size={15} /></button></div>
    </div>
    <p className="hours-target-note">{period.workingDays} weekdays × 8h = {formatHours(period.targetMinutes)} target for the full {periodNames[mode].toLowerCase()}. Weekend hours count toward net hours. CR is surplus and DR is shortfall.</p>
    <div className="table-scroll"><table><thead><tr><th>TEAM MEMBER</th><th>WEEK</th><th>MONTH</th><th>WEEKEND HOURS</th><th>CR</th><th>DR</th><th>DAYS LOGGED</th></tr></thead>
      <tbody>{rows.map(({ member, week, month, quarter, halfYear, year }, index) => {
        const totals = { week, month, quarter, 'half-year': halfYear, year }[mode];
        return <tr key={member.id}><td><span className="person-cell"><Avatar name={member.name} index={index} small /><span><b>{member.name}</b><small>{member.role}{member.active === false ? ' · Former member' : ''}</small></span></span></td>
          <td className="amount-cell">{formatHours(week.minutes)}</td><td className="amount-cell">{formatHours(month.minutes)}</td><td className="amount-cell">{formatHours(totals.weekendMinutes)}</td><td className="hours-credit">{formatHours(totals.credit)}</td><td className="hours-debit">{formatHours(totals.debit)}</td><td>{totals.days}</td></tr>;
      })}</tbody></table></div>
    {selectedMember && <div className="hours-member-details"><div className="panel-heading"><div><span className="section-kicker">DAILY DETAILS</span><h2>{selectedMember.name} · {mode}</h2></div></div>
      <div className="table-scroll"><table><thead><tr><th>DATE</th><th>STATUS</th><th>ARRIVAL</th><th>DEPARTURE</th><th>BREAKS</th><th>NET HOURS</th></tr></thead><tbody>{details.map(({ date, status, timing }) => <tr key={date}>
        <td>{shortDate(date)}</td><td>{attendanceStatusLabel(status)}</td><td>{timing?.arrivalTime || '—'}</td><td>{departureDisplay(timing) || '—'}</td><td>{breakDetails(timing) || '—'}</td>
        <td>{timing?.arrivalTime && timing?.departureTime ? formatHours(workedMinutes(timing)) : '—'}{timing?.needsReview && <small className="k50-review">Needs review</small>}</td>
      </tr>)}</tbody></table></div></div>}
    <div className="ledger-footer"><span>Only complete arrival and departure pairs count toward net hours.</span><span>Recorded breaks are deducted. Targets include all weekdays.</span></div>
  </section>;
}

function moveMonth(value, delta) {
  const [year, month] = value.split('-').map(Number);
  const date = new Date(year, month - 1 + delta, 1);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

function getReportRange(type, month, weekDate) {
  if (type === 'month') {
    const monthValue = /^\d{4}-\d{2}$/.test(month) ? month : today().slice(0, 7);
    const [year, monthNumber] = monthValue.split('-').map(Number);
    const lastDay = new Date(year, monthNumber, 0).getDate();
    const start = `${monthValue}-01`;
    const end = `${monthValue}-${pad(lastDay)}`;
    return { start, end, label: monthLabel(monthValue) };
  }
  if (type === 'week') {
    const weekValue = /^\d{4}-\d{2}-\d{2}$/.test(weekDate) ? weekDate : today();
    const date = new Date(`${weekValue}T12:00:00`);
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    const start = dateKey(date);
    date.setDate(date.getDate() + 6);
    const end = dateKey(date);
    return { start, end, label: `${shortDate(start)} – ${shortDate(end)}` };
  }
  return { start: null, end: null, label: 'Overall · all dates' };
}

function dateIsInRange(date, range) {
  return Boolean(date) && (!range.start || date >= range.start) && (!range.end || date <= range.end);
}

function CalendarGrid({ selectedMonth, selectedDate, monthDays, users, attendance, onSelect }) {
  const [year, month] = selectedMonth.split('-').map(Number);
  const leading = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  return <div className="calendar-grid"><div className="weekday-row">{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, i) => <span key={`${day}-${i}`}>{day}</span>)}</div><div className="day-grid">{Array.from({ length: leading }, (_, i) => <span key={`blank-${i}`} className="calendar-blank" />)}{monthDays.map((date) => {
    const marked = users.filter((user) => attendanceStatus(attendance[date]?.[user.id]) === 'present').length;
    const hasRecord = users.some((user) => Boolean(attendance[date]?.[user.id]));
    const allMarked = users.length > 0 && users.every((user) => Boolean(attendance[date]?.[user.id]));
    const isToday = date === today();
    return <button key={date} className={`day-cell ${date === selectedDate ? 'day-selected' : ''} ${isToday ? 'day-today' : ''}`} onClick={() => onSelect(date)}><span>{Number(date.slice(-2))}</span>{hasRecord && <i className={allMarked && marked === users.length ? 'day-dot day-dot-full' : 'day-dot'} />}</button>;
  })}</div></div>;
}

function K50SyncNote({ lastSynced, unavailable }) {
  return <div className="settings-footnote k50-sync"><Clock3 size={15} /><span>Last synced {unavailable ? 'Unavailable' : formatK50Sync(lastSynced)}{unavailable ? ' · Showing manual records' : ''}</span></div>;
}

function K50PunchDates({ days, unavailable, selected, onSelect }) {
  return <section className="panel punch-dates">
    <div><span className="section-kicker">FINGERPRINT ACTIVITY</span><h2>Recent punch dates</h2></div>
    {unavailable ? <p>Fingerprint records are currently unavailable.</p> : !days.length
      ? <p>No fingerprint punches have been received yet.</p>
      : <><p>Choose a date to view attendance. Saturday and Sunday punches are included.</p>
        <div className="punch-date-list">{days.map(({ date, scans, unmappedCount }) => <button key={date} type="button"
          className={`button button-small ${date === selected ? 'button-primary' : 'button-quiet'}`} onClick={() => onSelect(date)}>
          {shortDate(date, { weekday: 'short', month: 'short', day: 'numeric' })} · {scans} scans{unmappedCount ? ` · ${unmappedCount} unmapped` : ''}
        </button>)}</div></>}
  </section>;
}

function K50MappingRow({ id, mapping, users, onSave }) {
  const [memberId, setMemberId] = useState(mapping?.memberId || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setMemberId(mapping?.memberId || ''); }, [mapping?.memberId]);
  const save = async () => {
    setSaving(true); setError('');
    try { await onSave(id, memberId); }
    catch { setError('Could not save this mapping.'); }
    finally { setSaving(false); }
  };
  return <tr><td>{id}</td><td><select aria-label={`Team member for K50 ID ${id}`} value={memberId} onChange={(event) => setMemberId(event.target.value)} disabled={saving}><option value="">Unmapped</option>{users.filter((user) => user.active !== false || user.id === mapping?.memberId).map((user) => <option key={user.id} value={user.id}>{user.name}{user.active === false ? ' (former)' : ''}</option>)}</select></td><td><button className="button button-quiet button-small" disabled={saving || memberId === (mapping?.memberId || '')} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>{error && <small className="k50-review">{error}</small>}</td></tr>;
}

function K50MappingPanel({ ids, mappings, users, unavailable }) {
  return <details className="panel k50-mapping"><summary>K50 user mapping <span>· {ids.filter((id) => !mappings.some((mapping) => mapping.k50UserId === id && mapping.memberId)).length} unmapped</span></summary>
    {unavailable ? <p>Device data is unavailable. Manual attendance remains available.</p> : !ids.length ? <p>No K50 user IDs have been received yet.</p> :
      <div className="table-scroll"><table><thead><tr><th>K50 USER ID</th><th>TEAM MEMBER</th><th>ACTION</th></tr></thead><tbody>{ids.map((id) => <K50MappingRow key={id} id={id} mapping={mappings.find((mapping) => mapping.k50UserId === id)} users={users} onSave={saveK50Mapping} />)}</tbody></table></div>}
  </details>;
}

function MemberAttendance({ users, allUsers, statuses, onSetStatus, locked, variant = 'full', emptyAction }) {
  if (!allUsers.length) return <EmptyState icon={Users} title="Start with your team" description="Add your first member to begin recording attendance." action={<button className="button button-primary button-small" onClick={emptyAction}><Plus size={15} /> Add a member</button>} />;
  if (!users.length) return <div className="no-search-results">No team members match that search.</div>;
  return <div className={`attendance-table ${variant === 'overview' ? 'attendance-table-overview' : ''}`}><div className="attendance-table-head"><span>TEAM MEMBER</span><span>STATUS</span><span>MARK</span></div>{users.map((user, index) => {
    const record = attendanceRecord(statuses[user.id]);
    const status = record.status || '';
    const mark = (value) => {
      onSetStatus(user.id, value);
    };
    return <div className="attendance-row" key={user.id}><span className="person-cell"><Avatar name={user.name} index={index} small /><span><b>{user.name}</b><small>{user.role}</small></span></span><span className={`attendance-state ${status ? `state-${status.replace(' ', '-')}` : 'state-unmarked'}`}><i />{attendanceStatusLabel(status)}{record.needsReview && <small className="k50-review">Needs review</small>}</span>{variant === 'overview' ? <span className="attendance-actions"><select className="attendance-mark-select" aria-label={`Mark attendance for ${user.name}`} value={status} disabled={locked} onChange={(event) => { if (event.target.value) mark(event.target.value); }}><option value="" disabled>Mark status…</option>{attendanceStatuses.map((value) => <option key={value} value={value}>{attendanceStatusLabel(value)}</option>)}</select></span> : <span className="attendance-actions">{attendanceStatuses.map((value) => { const canClear = status === value; return <button key={value} title={canClear ? `Clear ${attendanceStatusLabel(value)} mark` : `Mark ${attendanceStatusLabel(value)}`} aria-label={canClear ? `${user.name}: clear ${attendanceStatusLabel(value)} mark` : `${user.name}: mark ${attendanceStatusLabel(value)}`} aria-pressed={status === value} disabled={locked} className={`attend-button attend-${value.replace(' ', '-')} ${status === value ? 'attend-selected' : ''}`} onClick={() => mark(value)}><span aria-hidden="true">{attendanceLabels[value]}</span></button>; })}</span>}</div>;
  })}</div>;
}

function PrintSheet({ activeTab, selectedMonth, selectedRecordsMonth, users, attendance, dues, expenses, laptops, equipment, officeEquipment, demands, offTimes, weekStart, weekEnd, hoursSummary }) {
  const headings = { attendance: 'Monthly attendance report', dues: 'Dues and payments summary', expenses: 'Other bills and expenses', laptops: 'Laptop register', 'it-equipment': 'IT equipment register', 'office-equipment': 'Office equipment register', demands: 'Demand requests', overview: 'Team overview' };
  const monthDays = activeTab === 'attendance' ? Array.from({ length: new Date(Number(selectedMonth.slice(0, 4)), Number(selectedMonth.slice(5, 7)), 0).getDate() }, (_, i) => `${selectedMonth}-${pad(i + 1)}`) : [];
  const userById = Object.fromEntries(users.map((user) => [user.id, user]));
  if (activeTab === 'off-time') {
    const logs = offTimes.filter((record) => record.date >= weekStart && record.date <= weekEnd && ['present', 'short leave'].includes(attendanceStatus(attendance[record.date]?.[record.userId]))).map((record) => withLegacyArrival(record, attendance))
      .sort((a, b) => a.date.localeCompare(b.date) || (userById[a.userId]?.name || '').localeCompare(userById[b.userId]?.name || ''));
    return <section className="print-sheet"><div className="print-brand">BaseGrid</div><h1>Weekly timesheet</h1><p>{shortDate(weekStart)} – {shortDate(weekEnd)}</p><div className="print-summary">Net hours per member</div><table><thead><tr><th>Team member</th><th>Role</th><th>Weekly net hours</th><th>CR</th><th>DR</th></tr></thead><tbody>{hoursSummary.map(({ member, weekMinutes, week }) => <tr key={member.id}><td>{member.name}</td><td>{member.role}</td><td>{formatHours(weekMinutes)}</td><td>{formatHours(week.credit)}</td><td>{formatHours(week.debit)}</td></tr>)}</tbody></table><div className="print-summary">Daily timing details</div><table><thead><tr><th>Date</th><th>Member</th><th>Arrival</th><th>Departure</th><th>Breaks</th><th>Net hours</th><th>Review</th></tr></thead><tbody>{logs.length ? logs.map((record) => <tr key={record.id}><td>{shortDate(record.date)}</td><td>{userById[record.userId]?.name || 'Removed member'}</td><td>{record.arrivalTime || '—'}</td><td>{departureDisplay(record) || '—'}</td><td>{breakDetails(record) || '—'}</td><td>{record.arrivalTime && record.departureTime ? formatHours(workedMinutes(record)) : 'Incomplete'}</td><td>{record.needsReview ? 'Needs review' : ''}</td></tr>) : <tr><td colSpan={7}>No timing records for this week.</td></tr>}</tbody></table><footer>BaseGrid · Weekly timesheet</footer></section>;
  }
  if (activeTab === 'dues-invoices') {
    const invoices = users.map((user) => ({ user, records: dues.filter((due) => due.userId === user.id && due.status === 'unpaid' && recordMonthOf(due.amountDate || due.dueDate || due.createdAt) === selectedRecordsMonth) })).filter(({ records }) => records.length);
    return <section className="print-sheet dues-invoice-print"><div className="print-brand">BaseGrid</div><h1>Dues invoices</h1><p>{monthLabel(selectedRecordsMonth)}</p><div className="print-summary">{invoices.length} members with outstanding balances</div>{invoices.length ? <div className="dues-invoice-grid">{invoices.map(({ user, records }) => <article className="dues-invoice-card" key={user.id}><header><div><span>Due invoice</span><h2>{user.name}</h2><small>{user.role}</small></div><b>{monthLabel(selectedRecordsMonth)}</b></header><table><thead><tr><th>Description</th><th>Date</th><th>Amount</th></tr></thead><tbody>{records.map((due) => <tr key={due.id}><td>{due.description}</td><td>{shortDate(due.amountDate || due.dueDate || due.createdAt)}</td><td>{money(due.amount)}</td></tr>)}</tbody></table><div className="invoice-subtotal"><span>Subtotal owed</span><b>{money(records.reduce((sum, due) => sum + Number(due.amount), 0))}</b></div></article>)}</div> : <p className="invoice-empty">No unpaid dues for {monthLabel(selectedRecordsMonth)}.</p>}<footer>BaseGrid · Shared workspace dues statement</footer></section>;
  }
  let columns = [];
  let rows = [];
  if (activeTab === 'attendance') {
    columns = ['Date', 'Team member', 'Role', 'Status', 'Review'];
    const activeUsers = users.filter((user) => user.active !== false);
    const formerUsers = users.filter((user) => user.active === false);
    rows = monthDays.flatMap((date) => [...activeUsers, ...formerUsers.filter((user) => attendance[date]?.[user.id])].map((user) => { const record = attendanceRecord(attendance[date]?.[user.id]); return [date, user.name, user.role, attendanceStatusLabel(record.status), record.needsReview ? 'Needs review' : '']; }));
  } else if (activeTab === 'dues') {
    columns = ['Team member', 'Description', 'Amount (PKR)', 'Amount date', 'Status'];
    rows = dues.filter((due) => recordMonthOf(due.amountDate || due.dueDate || due.createdAt) === selectedRecordsMonth).map((due) => [userById[due.userId]?.name || 'Removed member', due.description, money(due.amount), shortDate(due.amountDate || due.dueDate || due.createdAt), due.status === 'paid' ? 'Paid' : 'Unpaid']);
  } else if (activeTab === 'expenses') {
    columns = ['Amount date', 'Details', 'Category', 'Amount (PKR)'];
    rows = expenses.filter((expense) => recordMonthOf(expense.amountDate || expense.createdAt) === selectedRecordsMonth).map((expense) => [shortDate(expense.amountDate || expense.createdAt), expense.details, expense.category, money(expense.amount)]);
  } else if (activeTab === 'laptops') {
    columns = ['Team member', 'Role', 'Device', 'Status', 'Last updated'];
    rows = users.filter((user) => user.active !== false).map((user) => [user.name, user.role, 'Laptop', laptops[user.id] === 'out' ? 'Out' : 'In', laptops[`${user.id}:updated`] ? shortDate(laptops[`${user.id}:updated`]) : 'Not updated']);
  } else if (activeTab === 'it-equipment') {
    columns = ['Equipment', 'Category', 'Details / model', 'Quantity', 'Status', 'Assigned to', 'Serial / asset tag', 'Notes'];
    rows = equipment.map((item) => [item.name, item.category, item.details || '', item.quantity, item.status === 'in-use' ? 'In use' : 'Available', item.assignedTo || '', item.serial || '', item.notes || '']);
  } else if (activeTab === 'office-equipment') {
    columns = ['Item', 'Category', 'Details', 'Quantity', 'Status', 'Location / assigned to', 'Asset tag', 'Notes'];
    rows = officeEquipment.map((item) => [item.name, item.category, item.details || '', item.quantity, item.status === 'in-use' ? 'In use' : 'Available', item.assignedTo || '', item.serial || '', item.notes || '']);
  } else if (activeTab === 'demands') {
    columns = ['Request date', 'Team member', 'Demand / item', 'Quantity', 'Details / reason', 'Approval', 'Given'];
    rows = demands.filter((demand) => recordMonthOf(demand.requestedAt || demand.createdAt) === selectedRecordsMonth).map((demand) => [shortDate(demand.requestedAt || demand.createdAt), userById[demand.userId]?.name || 'Removed member', demand.title, Number(demand.quantity) || 1, demand.details || '', demand.approvalStatus === 'approved' ? 'Approved' : 'Not approved', demand.fulfillmentStatus === 'given' ? 'Given' : 'Not given']);
  } else {
    columns = ['Team member', 'Role', 'Contact'];
    rows = users.filter((user) => user.active !== false).map((user) => [user.name, user.role, user.contact || '']);
  }
  const companyMembers = users.filter((user) => user.active !== false).length;
  const reportMonth = ['dues', 'expenses', 'demands'].includes(activeTab) ? selectedRecordsMonth : selectedMonth;
  return <section className="print-sheet"><div className="print-brand">BaseGrid</div><h1>{headings[activeTab]}</h1><p>{['attendance', 'dues', 'expenses', 'demands'].includes(activeTab) ? monthLabel(reportMonth) : `Generated ${shortDate(today())}`}</p><div className="print-summary">{rows.length} {activeTab === 'attendance' ? 'attendance records' : 'records'} · {companyMembers} active {companyMembers === 1 ? 'member' : 'members'}</div><table><thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody>{rows.length ? rows.map((row, index) => <tr key={index}>{row.map((value, i) => <td key={i}>{value}</td>)}</tr>) : <tr><td colSpan={columns.length}>No records to show.</td></tr>}</tbody></table><footer>BaseGrid · Shared workspace report</footer></section>;
}

export default App;
