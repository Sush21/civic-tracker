// Turns one raw CSV record into named fields. Throws on anything that does not match the known layout.
export const HEADER = ['slno', 'id', 'ward', 'wodetails', 'contractor', 'brnumber', 'amount', 'nett', 'deduction'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Cell-level provenance: staging field -> source column.
export const FIELD_SOURCE = {
  slno: 'slno', bill_entry_id: 'id', ward_raw: 'ward', ward_number: 'ward', ward_key: 'ward',
  work_code: 'wodetails', description: 'wodetails',
  vendor_code: 'contractor', contractor_name: 'contractor',
  bill_number: 'brnumber', bill_date: 'brnumber', payment_number: 'brnumber', payment_date: 'brnumber',
  gross: 'amount', nett: 'nett', deduction: 'deduction',
};

export function isoDate(s) {
  const [d, m, y] = s.split('-');
  const mm = MONTHS.indexOf(m) + 1;
  const iso = `${y}-${String(mm).padStart(2, '0')}-${d}`;
  if (!mm || Number.isNaN(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso) throw new Error(`bad date ${s}`);
  return iso;
}

// The source joins a phone number to the name, usually at the end and sometimes also at the start.
// Any run of 9+ digits at either end is removed. The number is never kept, logged or hashed.
export function parseContractor(raw) {
  const changes = [];
  let s = raw.replace(/\s+/g, ' ').trim();
  if (s !== raw) changes.push('contractor_whitespace_collapsed');
  let vendor_code = null;
  const take = (re, note) => { const t = s.replace(re, ''); if (t !== s) { s = t.trim(); changes.push(note); } };
  take(/[\s,;:/\-]*\d{9,}$/, 'contractor_trailing_number_removed');
  const code = s.match(/^(\d{6})(?!\d)\s*/);
  if (code) { vendor_code = code[1]; s = s.slice(code[0].length); }
  take(/^\d{9,}[\s,;:/\-]*/, 'contractor_leading_number_removed');
  if (/\d{7,}/.test(s)) throw new Error('contractor still holds a long number after cleaning');
  return { vendor_code, contractor_name: s, changes };
}

export function parseRecord(cells, wardMap, wardMax) {
  if (cells.length !== HEADER.length) throw new Error(`expected ${HEADER.length} cells, got ${cells.length}`);
  const [slno, id, ward, details, contractor, br, ...money] = cells;
  const changes = [];
  if (!money.every((x) => /^\d+$/.test(x))) throw new Error('amount is not a whole number');
  const [gross, nett, deduction] = money.map(Number);
  if (gross !== nett + deduction) throw new Error('amount does not equal nett + deduction');

  const wardFix = ward.replace(/^o/i, '0');
  if (wardFix !== ward) changes.push('ward_letter_o_to_zero');
  if (!/^\d{1,4}$/.test(wardFix)) throw new Error('unreadable ward');
  const ward_number = Number(wardFix);
  if (ward_number < 1 || ward_number > wardMax) throw new Error(`ward outside 1-${wardMax}`);

  const wo = details.match(/^((\w+)-(\d+)-(\d+))<\/a>([\s\S]*)$/);
  if (!wo) throw new Error('unreadable work code');
  if (Number(wo[2].replace(/^o/i, '0')) !== ward_number) throw new Error('work code ward differs from ward column');

  const b = br.match(/^BR - (\d+) \/ (\d\d-\w{3}-\d{4})CBR - \/ Rtgs - (\d+) \/ (\d\d-\w{3}-\d{4})$/);
  if (!b) throw new Error('unreadable brnumber');
  const c = parseContractor(contractor);

  return {
    slno: Number(slno), bill_entry_id: id,
    ward_map: wardMap, ward_raw: ward, ward_number, ward_key: `${wardMap}:${String(ward_number).padStart(3, '0')}`,
    work_code: wo[1], description: wo[5],
    vendor_code: c.vendor_code, contractor_name: c.contractor_name,
    bill_number: b[1], bill_date: isoDate(b[2]), payment_number: b[3], payment_date: isoDate(b[4]),
    gross, nett, deduction,
    normalizations: [...changes, ...c.changes],
  };
}
