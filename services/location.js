// GeoJSON is longitude first. Leaflet and directions links use latitude first.
function validCoordinates(value) {
  return Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) &&
    Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90;
}

function pointFromForm({ longitude, latitude } = {}) {
  const fields = [longitude, latitude];
  if (!fields.every(value => typeof value === 'string' && /^-?\d{1,3}(?:\.\d{1,18})?$/.test(value))) return null;
  const coordinates = fields.map(Number);
  return validCoordinates(coordinates) ? { type: 'Point', coordinates } : null;
}

module.exports = { validCoordinates, pointFromForm, radii: [1, 2, 5, 10, 25] };
