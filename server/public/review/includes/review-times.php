<?php
declare(strict_types=1);
require_once __DIR__ . '/report-time.php';

/** Time-only edits retain the marker's calendar date in the server timezone. */
function ivr_annotation_time(mixed $value, float $reference): float
{
    if (!is_string($value) || !preg_match('/^(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?$/D', $value, $parts)) {
        throw new InvalidArgumentException('Enter a valid time for the request and action markers.');
    }
    $hour = (int) $parts[1]; $minute = (int) $parts[2]; $second = (int) ($parts[3] ?? 0);
    if ($hour > 23 || $minute > 59 || $second > 59) throw new InvalidArgumentException('Marker times must be valid times of day.');
    $clock = sprintf('%02d:%02d:%02d', $hour, $minute, $second) . '.' . str_pad($parts[4] ?? '', 6, '0');
    $timezone = ivr_report_timezone();
    $original = DateTimeImmutable::createFromFormat('U.u', sprintf('%.6F', $reference))->setTimezone($timezone);
    // HTML time inputs display milliseconds; preserve finer precision when unchanged.
    if (substr($clock, 0, 12) === $original->format('H:i:s.v')) return $reference;
    $local = $original->format('Y-m-d') . ' ' . $clock;
    // Prefer the original UTC offset during the repeated hour at DST fall-back.
    $date = DateTimeImmutable::createFromFormat('!Y-m-d H:i:s.u', $local, new DateTimeZone($original->format('P')));
    if ($date->setTimezone($timezone)->format('Y-m-d H:i:s.u') !== $local) {
        $date = DateTimeImmutable::createFromFormat('!Y-m-d H:i:s.u', $local, $timezone);
    }
    if ($date->format('Y-m-d H:i:s.u') !== $local || (float) $date->format('U.u') <= 0) {
        throw new InvalidArgumentException('That time does not exist on the marker date in the server timezone.');
    }
    return (float) $date->format('U.u');
}
