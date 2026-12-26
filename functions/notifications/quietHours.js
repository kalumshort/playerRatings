// Quiet hours for push. users/{uid}.pushQuietHours = { start, end } in whole
// hours, UK time. Off when missing. A window may cross midnight (22 → 8).
// Pure, so it is unit-tested.

const validHour = (h) => Number.isInteger(h) && h >= 0 && h <= 23;

const londonHour = (date) =>
  Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" })
      .format(date),
  );

// True when `date` falls inside the fan's quiet hours.
const inQuietHours = (quiet, date = new Date()) => {
  if (!quiet || !validHour(quiet.start) || !validHour(quiet.end) || quiet.start === quiet.end) {
    return false;
  }
  const h = londonHour(date);
  return quiet.start < quiet.end ?
    h >= quiet.start && h < quiet.end :
    h >= quiet.start || h < quiet.end;
};

module.exports = { inQuietHours, londonHour };
