export function annotationTimeValue(epoch, timezone) {
  if (epoch == null) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone:timezone, hourCycle:'h23', hour:'2-digit', minute:'2-digit',
    second:'2-digit', fractionalSecondDigits:3,
  }).formatToParts(new Date(epoch * 1000));
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.hour}:${values.minute}:${values.second}.${values.fractionalSecond}`;
}

export function fillAnnotationTimes(review, timezone) {
  document.getElementById('annotationRequestName').value = String(review.id).replace(/^(R\d+)-\d{6}$/, '$1');
  document.getElementById('annotationMatch').value = review.matchNumber ?? '';
  document.getElementById('annotationRound').value = review.round ?? '';
  document.getElementById('annotationRequestTime').value = annotationTimeValue(review.rm, timezone);
  document.getElementById('annotationActionTime').value = annotationTimeValue(review.aur, timezone);
}
