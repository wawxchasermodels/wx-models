# Zoomable nationwide roads, shields and towns (12-10)
Run in order (paths inside the scripts point at the work box; adjust T / D):
1. Download Census TIGER 2024 PRISECROADS per state (https://www2.census.gov/geo/tiger/TIGER2024/PRISECROADS/tl_2024_<fips>_prisecroads.zip, public domain) into ./tiger
2. roads_build.py  -> roads_raw.pkl (Interstates, US routes, state highways S1100; Bus/Alt/Byp/Spur/Loop variants dropped)
3. tiles_out.py <outdir> -> data/us/t_<x>_<y>.json (6 x 4 degree tiles: lines + shield points), roads_over.json (Interstates for the far-out view), index.json
4. shields_out.py -> shields/<I-90|US-12|S-20>.png + shields_index.json (official MUTCD I / US markers from the cached Commons PD SVGs, generic state markers)
5. places_us_build.py -> data/places_us.json (GeoNames US populated places 10,000+, lower 48; names already in towns.json / places*.json skipped)
6. coverage.py -> per-state counts
After building the tiles and shields, run roads_complete.py <data/us dir> <tiger dir> to add every remaining
Census primary and secondary road (scenic, directional and lettered mainline sections, branches, named parkways
and other secondary roads). It preserves existing geometry and shields. Bump RDV in slayers/zoom/embed.js after changing road data.

Zoom thresholds live in slayers/zoom/embed.js (initRoads: ZADJ-normalised so every frame size shows the same roads at the same ground span).
