"""OR/ID zone list for the Studio / site Active Alerts map.

Western Oregon (Benjamin 2026-11-28): every NWS zone and county west of the
Cascade crest — coast, Coast Range, Willamette Valley, Cascade west slopes
and foothills, and SW Oregon including the Rogue and Umpqua valleys — plus
Oregon coastal marine zones. Existing Washington-border counties in eastern
Oregon and Idaho panhandle / Palouse counties stay on the map. East-of-crest
Oregon (Klamath Basin, Central Oregon / Bend, Baker, Malheur, etc.) stays
off unless it was already included as a Washington-border county.

Facebook posting watchers are unchanged.
"""
# Oregon counties bordering Washington (west to east along the Columbia).
OR_BORDER = [
    ("ORC007", "Clatsop", "41007"),
    ("ORC009", "Columbia", "41009"),
    ("ORC051", "Multnomah", "41051"),
    ("ORC027", "Hood River", "41027"),
    ("ORC065", "Wasco", "41065"),
    ("ORC055", "Sherman", "41055"),
    ("ORC021", "Gilliam", "41021"),
    ("ORC049", "Morrow", "41049"),
    ("ORC059", "Umatilla", "41059"),
    ("ORC063", "Wallowa", "41063"),
]

# Oregon coast counties (full county UGCs). Lane and Douglas are in OR_WEST.
OR_COAST = [
    ("ORC007", "Clatsop", "41007"),  # also a border county
    ("ORC057", "Tillamook", "41057"),
    ("ORC041", "Lincoln", "41041"),
    ("ORC011", "Coos", "41011"),
    ("ORC015", "Curry", "41015"),
]

# Rest of western Oregon: Willamette Valley, west-slope Cascades, Rogue / Umpqua.
OR_WEST = [
    ("ORC067", "Washington", "41067"),
    ("ORC071", "Yamhill", "41071"),
    ("ORC005", "Clackamas", "41005"),
    ("ORC053", "Polk", "41053"),
    ("ORC047", "Marion", "41047"),
    ("ORC003", "Benton", "41003"),
    ("ORC043", "Linn", "41043"),
    ("ORC039", "Lane", "41039"),
    ("ORC019", "Douglas", "41019"),
    ("ORC033", "Josephine", "41033"),
    ("ORC029", "Jackson", "41029"),
]

# Idaho counties bordering Washington (north to south along the panhandle).
ID_BORDER = [
    ("IDC021", "Boundary", "16021"),
    ("IDC017", "Bonner", "16017"),
    ("IDC055", "Kootenai", "16055"),
    ("IDC009", "Benewah", "16009"),
    ("IDC057", "Latah", "16057"),
    ("IDC069", "Nez Perce", "16069"),
]

# Forecast zones from NWS (PQR 101-128, MFR west-of-crest, plus existing PDT border).
FORECAST_ZONES = [
    # PQR coast + coast range + lower Columbia / Portland / Gorge
    "ORZ101",  # Clatsop County Coast
    "ORZ102",  # Tillamook County Coast
    "ORZ103",  # Central Coast of Oregon (Lincoln, Lane coastal)
    "ORZ104",  # North Oregon Coast Range Lowlands
    "ORZ105",  # Central Oregon Coast Range Lowlands
    "ORZ106",  # North Oregon Coast Range
    "ORZ107",  # Central Oregon Coast Range
    "ORZ108",  # Lower Columbia River
    "ORZ109",  # Tualatin Valley
    "ORZ110",  # West Hills and Chehalem Mountains
    "ORZ111",  # Inner Portland Metro
    "ORZ112",  # East Portland Metro
    "ORZ113",  # Outer Southeast Portland Metro
    "ORZ114",  # West Central Willamette Valley
    "ORZ115",  # East Central Willamette Valley
    "ORZ116",  # Benton County Lowlands
    "ORZ117",  # Linn County Lowlands
    "ORZ118",  # Lane County Lowlands (Eugene)
    "ORZ119",  # West Columbia River Gorge of Oregon above 500 ft
    "ORZ120",  # West Columbia River Gorge I-84 Corridor
    "ORZ121",  # Upper Hood River Valley
    "ORZ122",  # Central Columbia River Gorge I-84 Corridor
    "ORZ123",  # Clackamas County Cascade Foothills
    "ORZ124",  # Cascade Foothills of Marion and Linn Counties
    "ORZ125",  # Lane County Cascade Foothills
    "ORZ126",  # North Oregon Cascades
    "ORZ127",  # Cascades of Marion and Linn Counties
    "ORZ128",  # Cascades of Lane County
    # PDT border / gorge / basin / Blues / Wallowa (already on the map)
    "ORZ041",  # East Columbia River Gorge
    "ORZ044",  # Lower Columbia Basin of Oregon
    "ORZ050",  # Wallowa County
    "ORZ502",  # Northern Blue Mountains of Oregon
    "ORZ503",  # Southern Blue Mountains of Oregon
    "ORZ505",  # John Day Basin
    "ORZ507",  # Foothills of the Northern Blue Mountains of Oregon
    "ORZ508",  # Foothills of the Southern Blue Mountains of Oregon
    "ORZ509",  # East Slopes of the Oregon Cascades
    "ORZ510",  # North Central Oregon
    # MFR south coast, Umpqua, Rogue, and southern Cascades / Siskiyous
    "ORZ021",  # South Central Oregon Coast (Coos, Curry, Douglas coastal)
    "ORZ022",  # Curry County Coast
    "ORZ023",  # Central Douglas County (Umpqua / Roseburg)
    "ORZ024",  # Eastern Curry County and Josephine County
    "ORZ025",  # Eastern Douglas County Foothills
    "ORZ026",  # Jackson County (Rogue Valley / Medford)
    "ORZ027",  # South Central Oregon Cascades
    "ORZ028",  # Siskiyou Mountains and Southern Oregon Cascades
    # Idaho panhandle / Palouse / Lewiston
    "IDZ001",  # Northern Panhandle
    "IDZ002",  # Coeur d'Alene Area
    "IDZ003",  # Idaho Palouse
    "IDZ004",  # Central Panhandle Mountains
    "IDZ026",  # Lewiston Area
    "IDZ027",  # Lewis and Southern Nez Perce Counties
]

# Oregon-coast marine not already in the WA pack (PZZ251/271 are already present).
MARINE_ZONES = [
    "PZZ210",  # Columbia River Bar
    "PZZ252",  # Cape Falcon to Cape Foulweather out 10 nm
    "PZZ253",  # Cape Foulweather to Florence out 10 nm
    "PZZ272",  # Cape Falcon to Cape Foulweather 10-60 nm
    "PZZ273",  # Cape Foulweather to Florence 10-60 nm
    "PZZ350",  # Florence to Cape Blanco out 10 nm
    "PZZ356",  # Florence to Cape Blanco 10-60 nm
    "PZZ370",  # Cape Blanco to Point St. George out 10 nm
    "PZZ376",  # Cape Blanco to Point St. George 10-60 nm
]

# East of the Cascade crest (and far-east Oregon) — do not add. Border PDT
# zones already in FORECAST_ZONES are not listed here.
EXCLUDED_FORECAST = {
    "ORZ029",  # Klamath Basin
    "ORZ030",  # Northern and Eastern Klamath County and Western Lake County
    "ORZ031",  # Central and Eastern Lake County
    "ORZ049",  # Grande Ronde Valley
    "ORZ061",  # Harney County
    "ORZ062",  # Baker County
    "ORZ063",  # Malheur County
    "ORZ064",  # Oregon Lower Treasure Valley
    "ORZ506",  # Ochoco-John Day Highlands
    "ORZ511",  # Central Oregon (Bend / Redmond)
}

# Few main towns for the new areas (collision layout still applies).
# Do not add "Newport" — that name is already the town in Washington.
NEW_TOWNS = [
    {"n": "Portland", "lat": 45.5152, "lon": -122.6784, "pop": 652503, "notable": True, "tier": 0},
    {"n": "Astoria", "lat": 46.1879, "lon": -123.8313, "pop": 10181, "notable": True, "tier": 0},
    {"n": "Hood River", "lat": 45.7054, "lon": -121.5215, "pop": 8313, "notable": True, "tier": 0},
    {"n": "The Dalles", "lat": 45.5946, "lon": -121.1787, "pop": 16010, "notable": True, "tier": 0},
    {"n": "Pendleton", "lat": 45.6721, "lon": -118.7886, "pop": 17107, "notable": True, "tier": 0},
    {"n": "Tillamook", "lat": 45.4562, "lon": -123.8440, "pop": 5204, "notable": True, "tier": 1},
    {"n": "Lincoln City", "lat": 44.9582, "lon": -124.0179, "pop": 9815, "notable": True, "tier": 1},
    {"n": "Florence", "lat": 43.9826, "lon": -124.0998, "pop": 9396, "notable": True, "tier": 1},
    {"n": "Coos Bay", "lat": 43.3665, "lon": -124.2179, "pop": 15985, "notable": True, "tier": 0},
    {"n": "Brookings", "lat": 42.0526, "lon": -124.2839, "pop": 6744, "notable": True, "tier": 1},
    {"n": "Salem", "lat": 44.9429, "lon": -123.0351, "pop": 175535, "notable": True, "tier": 0},
    {"n": "Eugene", "lat": 44.0521, "lon": -123.0868, "pop": 176654, "notable": True, "tier": 0},
    {"n": "Hillsboro", "lat": 45.5229, "lon": -122.9898, "pop": 106447, "notable": True, "tier": 0},
    {"n": "Medford", "lat": 42.3265, "lon": -122.8756, "pop": 85824, "notable": True, "tier": 0},
    {"n": "Corvallis", "lat": 44.5646, "lon": -123.2620, "pop": 59922, "notable": True, "tier": 0},
    {"n": "Albany", "lat": 44.6365, "lon": -123.1059, "pop": 56472, "notable": True, "tier": 0},
    {"n": "Grants Pass", "lat": 42.4390, "lon": -123.3284, "pop": 39189, "notable": True, "tier": 0},
    {"n": "Oregon City", "lat": 45.3573, "lon": -122.6068, "pop": 37572, "notable": True, "tier": 1},
    {"n": "McMinnville", "lat": 45.2101, "lon": -123.1987, "pop": 34319, "notable": True, "tier": 1},
    {"n": "Roseburg", "lat": 43.2165, "lon": -123.3417, "pop": 23683, "notable": True, "tier": 0},
    {"n": "Ashland", "lat": 42.1946, "lon": -122.7095, "pop": 21360, "notable": True, "tier": 1},
    {"n": "Coeur d'Alene", "lat": 47.6777, "lon": -116.7805, "pop": 54628, "notable": True, "tier": 0},
    {"n": "Sandpoint", "lat": 48.2766, "lon": -116.5535, "pop": 9864, "notable": True, "tier": 0},
    {"n": "Moscow", "lat": 46.7324, "lon": -117.0002, "pop": 25435, "notable": True, "tier": 0},
    {"n": "Lewiston", "lat": 46.4165, "lon": -117.0177, "pop": 34203, "notable": True, "tier": 0},
]

MAIN_ORID = {"Portland", "Astoria", "Hood River", "The Dalles", "Pendleton",
             "Coos Bay", "Salem", "Eugene", "Medford", "Hillsboro",
             "Corvallis", "Roseburg", "Grants Pass",
             "Coeur d'Alene", "Sandpoint", "Moscow", "Lewiston"}
COASTAL_ORID = {"Astoria", "Tillamook", "Lincoln City", "Florence", "Coos Bay", "Brookings"}


def county_ids():
    seen, out = set(), []
    for row in OR_BORDER + OR_COAST + OR_WEST + ID_BORDER:
        if row[0] not in seen:
            seen.add(row[0]); out.append(row)
    return out


def all_new_zone_ids():
    ids = [c[0] for c in county_ids()] + list(FORECAST_ZONES) + list(MARINE_ZONES)
    bad = set(ids) & EXCLUDED_FORECAST
    if bad:
        raise SystemExit("excluded zone slipped in: " + ",".join(sorted(bad)))
    return ids
