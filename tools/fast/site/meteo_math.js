/* Shared meteorological math — single source of truth for viewer.js, meteograms.js, studio.js, and obs.js. */
(function (root) {
  "use strict";

  const KT_TO_MPH = 1.15077945;
  const DEFAULT_FRZ_SNOW_OFFSET = 1000;
  const DEWPOINT_LAPSE_RATIO = 0.28;   // ~1.0 F / 1,000 ft vs temperature 3.56 F / 1,000 ft

  function rhFromDewpointF(tF, tdF) {
    const tc = (tF - 32) / 1.8;
    const dc = (tdF - 32) / 1.8;
    const es = Math.exp((17.625 * dc) / (243.04 + dc));
    const e0 = Math.exp((17.625 * tc) / (243.04 + tc));
    return Math.max(0, Math.min(100, (100 * es) / e0));
  }

  function windChillF(tF, mph) {
    if (tF <= 50 && mph >= 3) {
      const p = Math.pow(mph, 0.16);
      return 35.74 + 0.6215 * tF - 35.75 * p + 0.4275 * tF * p;
    }
    return tF;
  }

  function heatIndexF(tF, rh) {
    if (tF < 80 || rh == null || !isFinite(rh)) return tF;
    const R = Math.max(0, Math.min(100, rh));
    // NWS Steadman pre-check before applying full Rothfusz regression
    let hi = 0.5 * (tF + 61.0 + (tF - 68.0) * 1.2 + R * 0.094);
    if ((hi + tF) * 0.5 >= 80) {
      hi = -42.379 + 2.04901523 * tF + 10.14333127 * R - 0.22475541 * tF * R
        - 0.00683783 * tF * tF - 0.05481717 * R * R
        + 0.00122874 * tF * tF * R + 0.00085282 * tF * R * R
        - 0.00000199 * tF * tF * R * R;
      if (R < 13 && tF <= 112) {
        hi -= ((13 - R) / 4) * Math.sqrt((17 - Math.abs(tF - 95)) / 17);
      } else if (R > 85 && tF <= 87) {
        hi += ((R - 85) / 10) * ((87 - tF) / 5);
      }
    }
    return hi;
  }

  function feelsObs(tF, ktWind, rh) {
    if (tF == null || !isFinite(tF)) return null;
    const mph = ktWind == null ? null : ktWind * KT_TO_MPH;
    if (tF <= 50 && mph != null && mph >= 3) {
      return { v: windChillF(tF, mph), k: "wc" };
    }
    if (tF >= 80 && rh != null && isFinite(rh)) {
      return { v: heatIndexF(tF, rh), k: "hx" };
    }
    return null;
  }

  function feelsGridValue(tF, tdF, uKt, vKt) {
    const mph = Math.hypot(uKt, vKt) * KT_TO_MPH;
    if (tF <= 50 && mph >= 3) return windChillF(tF, mph);
    if (tF >= 80) return heatIndexF(tF, rhFromDewpointF(tF, tdF));
    return tF;
  }

  function correctDewpointF(d2mF, t2mCorr, correctedT2mF) {
    if (d2mF == null || !isFinite(d2mF)) return d2mF;
    let v = d2mF + (t2mCorr || 0) * DEWPOINT_LAPSE_RATIO;
    if (correctedT2mF != null && isFinite(correctedT2mF)) v = Math.min(v, correctedT2mF);
    return v;
  }

  function snowLevelSeries(frzArr, snwlvlArr) {
    if (snwlvlArr && snwlvlArr.some((v) => v != null && isFinite(v))) return snwlvlArr;
    if (!frzArr) return null;
    return frzArr.map((v) => (v == null ? null : Math.max(0, v - DEFAULT_FRZ_SNOW_OFFSET)));
  }

  const api = {
    KT_TO_MPH,
    DEFAULT_FRZ_SNOW_OFFSET,
    DEWPOINT_LAPSE_RATIO,
    rhFromDewpointF,
    windChillF,
    heatIndexF,
    feelsObs,
    feelsGridValue,
    correctDewpointF,
    snowLevelSeries,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.MeteoMath = api;
})(typeof window !== "undefined" ? window : globalThis);
