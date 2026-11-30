'use strict';

function createClock(timezone = 'UTC') {
  if (typeof timezone !== 'string' || !timezone.trim()) throw new RangeError('fpConf.timezone must be a valid IANA timezone');
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-CA-u-ca-iso8601-nu-latn', {
      timeZone:timezone, year:'numeric', month:'2-digit', day:'2-digit',
      hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23',timeZoneName:'longOffset',
    });
  } catch { throw new RangeError(`Invalid fpConf.timezone: ${timezone}`); }
  function parts(value = Date.now()) {
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) throw new RangeError('Invalid timestamp');
    const fields = Object.fromEntries(formatter.formatToParts(date).map(part=>[part.type,part.value]));
    return {date:`${fields.year}-${fields.month}-${fields.day}`,time:`${fields.hour}:${fields.minute}:${fields.second}`,
      milliseconds:String(date.getUTCMilliseconds()).padStart(3,'0'),offset:fields.timeZoneName==='GMT'?'+00:00':fields.timeZoneName.replace(/^GMT/,'')};
  }
  return {timezone,parts,format(value = Date.now()) {
    const p = parts(value); return `${p.date}T${p.time}.${p.milliseconds}${p.offset}`;
  }};
}
module.exports = {createClock};
