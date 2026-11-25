"""Studio / WA Maps gusts (11-04-26, t2310u; period titles 11-25-26, t3384u).

Was: Impact titles "<Day> Predicted Max Wind Gusts" per weekday.
Now: delegates to build_period_titles.py, which writes PT day-range titles
("<Day> Possible Wind Gusts" / "<Day>-<Day> Possible Wind Gusts") plus the
same rule for precip, snow, kuchera, and snod.

  python3 build_gust_titles.py <site/wamaps/kit>
"""
import os, sys
import build_period_titles as B
if __name__ == "__main__":
    B.main()
