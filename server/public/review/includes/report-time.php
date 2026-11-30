<?php
declare(strict_types=1);
require_once dirname(__DIR__, 2) . '/admin/data/common.php';

function ivr_report_timezone(): DateTimeZone
{
    static $timezone = null;
    return $timezone ??= new DateTimeZone(management_config()['timezone']);
}

function ivr_report_date(mixed $epochUs): string
{
    if ($epochUs === null || $epochUs === '') return '—';
    $seconds = (int) floor((int) $epochUs / 1000000);
    return (new DateTimeImmutable('@' . $seconds))
        ->setTimezone(ivr_report_timezone())
        ->format('D, M d');
}

function ivr_report_timestamp(mixed $epochUs): string
{
    if ($epochUs === null || $epochUs === '') return '—';
    $seconds = (int) floor((int) $epochUs / 1000000);
    return (new DateTimeImmutable('@' . $seconds))
        ->setTimezone(ivr_report_timezone())
        ->format('g:i:s A');
}
