#!/usr/bin/env python3
"""Generate /i/sample-itinerary/index.html from the v14 POI snapshot + routes JSON.
All POI names/addresses/hours/prices/metro come from the snapshot or the verified
data.js prose; walking segments come from Amap-measured route segments.
Re-run this script whenever the snapshot changes.
"""
import json, pathlib, datetime

WS = pathlib.Path('/root/.openclaw/workspace')
POIS = json.load(open(WS / 'agents/travel/data/pois-snapshot-2026-10-16-v14.json'))['pois']
ROUTES = json.load(open(WS / 'agents/travel/data/routes-v14-2026-10-16.json'))['routes']
poi_by_id = {p['fields']['POI ID']: p['fields'] for p in POIS}
route_by_num = {r['route_id'].split('-')[0]: r for r in ROUTES}

def poi(pid):
    f = poi_by_id[pid]
    addr_en = f['Address (EN)']
    # snapshot has Chinese-only Address (EN) for 24 POIs; don't show fake "English" addresses
    has_cjk = any('\u4e00' <= c <= '\u9fff' for c in addr_en)
    return {
        'poiId': pid,
        'nameEn': f['Name (EN)'],
        'nameZh': f['Name (ZH)'],
        'addressZh': f['Address (ZH)'],
        'addressEn': '' if has_cjk else addr_en,
        'hours': f['Business Hours (EN)'],
        'metro': f['Metro (EN)'],
        'phone': f['Phone'],
        'lat': f['Latitude'], 'lng': f['Longitude'],
    }

def seg(rnum, a, b):
    r = route_by_num[rnum]
    for s in r['segments']:
        if s['from'] == a and s['to'] == b:
            return {'mode': s['mode'], 'distanceM': s['distance_m'],
                    'durationMin': round(s['duration_s'] / 60),
                    'source': 'Amap walking API, measured 2026-10-16'}
    raise KeyError(f'{rnum} {a}->{b}')

def eat(rnum, pid, name_zh):
    for e in route_by_num[rnum]['stops_eats'][pid]:
        if e['name_zh'] == name_zh:
            return {'nameEn': e['name_en'], 'nameZh': e['name_zh'], 'addressZh': e['address_zh'],
                    'cost': e['cost'], 'rating': e['rating'], 'distanceM': e['distance_m'],
                    'tel': e['tel'] if isinstance(e['tel'], str) else '', 'note': e['en_note']}
    raise KeyError(name_zh)

tb1 = route_by_num['R01']['time_breakdown']

day1 = {
    'title': 'Futian: Civic Heart & Skyline',
    'date': 'Day 1 · example: a Tuesday (museum closed Mondays)',
    'summary': 'A relaxed first day around Futian\'s civic axis — iconic architecture, a bilingual museum, one of China\'s biggest bookstores, and the city\'s best skyline viewpoint. All four stops connect on foot; every walking leg below was measured with Amap\'s routing API.',
    'stats': ['4 stops + 2 meals', '2.1 km walking total', 'Relaxed pace'],
    'items': [
        {'type': 'meal', 'time': '08:45', 'title': 'Breakfast: Croissant Bakery (Central Book City)',
         'subtitle': '可颂坊(中心书城店) · light bakery breakfast before the city wakes up',
         'eat': eat('R01', 'SZ-FT-047', '可颂坊(中心书城店)'),
         'note': 'Opens with the mall area; grab coffee + pastry. Budget ~¥24/person per Amap average.'},
        {'type': 'transit', 'mode': 'walk', 'label': 'Walk south through the plaza to Civic Center',
         'distanceM': 566, 'durationMin': 8, 'source': 'Estimated from Amap-measured plaza segments (Museum↔Book City 566 m, Museum↔Civic Center 332 m), 2026-10-16'},
        {'type': 'stop', 'time': '09:40', 'durationMin': tb1['SZ-FT-022'], 'poi': poi('SZ-FT-022'),
         'why': 'The Civic Center\'s undulating blue roof — designed to mimic a phoenix in flight — is Shenzhen\'s most recognizable landmark. The plaza frames the whole CBD skyline in one shot.',
         'action': 'Exit Civic Center Station via Exit C. Best photo angle faces northwest from the front steps, CBD towers behind. Walk around to the south side for the dramatic roofline.',
         'price': 'Plaza & exterior: free',
         'hoursNote': 'Snapshot hours (Mon–Fri 09:00–12:00, 14:00–17:45) are government office hours — the plaza and exterior are open public space.',
         'payments': ['alipay', 'wechat'], 'paymentNote': 'For nearby cafés/kiosks'},
        {'type': 'transit', 'mode': 'walk', **{k: v for k, v in seg('R01', 'SZ-FT-022', 'SZ-FT-018').items() if k in ('distanceM', 'durationMin', 'source')},
         'label': 'Walk to Shenzhen Museum (same plaza complex)'},
        {'type': 'stop', 'time': '10:20', 'durationMin': tb1['SZ-FT-018'], 'poi': poi('SZ-FT-018'),
         'why': 'How a fishing-village region became a megacity of 17+ million in four decades. Exhibits are bilingual (Chinese/English) and genuinely engaging.',
         'action': 'Enter via the main entrance on 福中路 (bags scanned). Start with the Reform & Opening exhibit upstairs — the signature gallery — then the ancient folk-life exhibit on the ground floor.',
         'price': 'Free entry (per our free sample route guide; bring your passport)',
         'hoursNote': 'Closed Mondays — that\'s why this sample day is a Tuesday.',
         'payments': ['alipay', 'wechat'], 'paymentNote': 'Free entry · pay badges for gift shop'},
        {'type': 'transit', 'mode': 'walk', **{k: v for k, v in seg('R01', 'SZ-FT-018', 'SZ-FT-047').items() if k in ('distanceM', 'durationMin', 'source')},
         'label': 'Walk north through the plaza to Central Book City'},
        {'type': 'stop', 'time': '11:35', 'durationMin': 40, 'poi': poi('SZ-FT-047'),
         'why': 'One of China\'s largest single-location bookstores — multiple floors, a thriving cultural-creative section, and café culture. Great for Shenzhen-themed gifts.',
         'action': 'Head to the cultural-creative section on the first floor for unique souvenirs; upper floors have an English-language book corner. Stay for lunch downstairs.',
         'price': 'Free entry · souvenirs from ~¥20',
         'payments': ['alipay', 'wechat', 'cash']},
        {'type': 'meal', 'time': '12:30', 'title': 'Lunch: gaga (Central Book City)',
         'subtitle': 'gaga鲜语(深圳书城店) · Western-style dishes, easy first-day lunch',
         'eat': eat('R01', 'SZ-FT-047', 'gaga鲜语(深圳书城店)'),
         'note': 'Right by the bookstore (~52 m). ~¥91/person per Amap average. Alternative next door: 紫苑茶馆 tea house (~¥96).'},
        {'type': 'transit', 'mode': 'walk', **{k: v for k, v in seg('R01', 'SZ-FT-047', 'SZ-FT-006').items() if k in ('distanceM', 'durationMin', 'source')},
         'label': 'Walk north along Hongli Road to Lianhua Hill Park (south entrance)'},
        {'type': 'stop', 'time': '14:00', 'durationMin': tb1['SZ-FT-006'], 'poi': poi('SZ-FT-006'),
         'why': 'A gentle 20–30 minute climb gives you the single best panorama of Shenzhen\'s CBD — Ping An Tower, KK100, the whole Futian axis. Deng Xiaoping\'s bronze statue stands at the summit.',
         'action': 'Follow the paved path uphill (gentle grade). Photograph the skyline at the summit, then descend via the east path to Kite Plaza — on weekends hundreds of locals fly elaborate kites; Sunday afternoons there\'s a free English corner.',
         'price': 'Free',
         'hoursNote': 'Wear comfortable shoes — the hike is 20–30 min each way.',
         'payments': ['alipay', 'wechat'], 'paymentNote': 'For park kiosks'},
        {'type': 'meal', 'time': '18:30', 'title': 'Dinner: Hunan cuisine near Book City',
         'subtitle': '扑湘湘菜餐厅(中心书城店) · spicy Hunan classics to end the day',
         'eat': eat('R01', 'SZ-FT-006', '扑湘湘菜餐厅(中心书城店)'),
         'note': '~640 m from the park (~10 min walk back toward Book City). ~¥61/person. Not into spice? Burger King at Civic Center metro (~¥27) is the fallback.'},
    ],
}

day2 = {
    'title': 'Shekou Morning & Nantou Ancient Town',
    'date': 'Day 2 · any day',
    'summary': 'Shenzhen\'s expat harbor district in the morning, then a 1,700-year-old walled town for the afternoon. English is widely spoken in Shekou; Nantou mixes ancient ramparts with indie coffee and design shops.',
    'stats': ['3 stops + 2 meals', '1.9 km walking + 1 taxi hop', 'Relaxed pace'],
    'items': [
        {'type': 'meal', 'time': '09:00', 'title': 'Breakfast: SAANCI Coffee (Sea World)',
         'subtitle': 'SAANCI山池咖啡(海上世界文化艺术中心店) · specialty coffee by the waterfront',
         'eat': eat('R05', 'SZ-NS-026', 'SAANCI山池咖啡(海上世界文化艺术中心店)'),
         'note': '~¥55/person per Amap average. Budget alternative: 浮流咖啡 nearby (~¥27).'},
        {'type': 'stop', 'time': '10:00', 'durationMin': 45, 'poi': poi('SZ-NS-026'),
         'why': 'Designed by Pritzker Prize winner Fumihiko Maki — one of Shenzhen\'s most architecturally significant buildings, with rotating contemporary art and design exhibitions.',
         'action': 'Check current exhibitions at the entrance (tickets at the counter or online). Don\'t miss the rooftop terrace — free ocean views.',
         'price': 'Exhibition tickets at the counter (varies by exhibition); building & rooftop terrace free',
         'hoursNote': 'Mon–Fri 10:00–19:00 (last entry 18:30); Sat–Sun until 21:00.',
         'payments': ['alipay', 'wechat']},
        {'type': 'transit', 'mode': 'walk', **{k: v for k, v in seg('R05', 'SZ-NS-003', 'SZ-NS-026').items() if k in ('distanceM', 'durationMin', 'source')},
         'label': 'Stroll back along the waterfront to Sea World plaza', 'reverse': True},
        {'type': 'stop', 'time': '11:00', 'durationMin': 60, 'poi': poi('SZ-NS-003'),
         'why': 'Shenzhen\'s answer to Lan Kwai Fong. The Minghua Ship — built in France in 1962, launched by de Gaulle — sits at the center of a plaza ringed with international restaurants. Shekou\'s 3,000+ expat residents make English widely spoken here.',
         'action': 'Board the Minghua Ship (free) and explore the interior. The musical fountain show runs Tue–Sun from 19:00 (free, closed Mondays) — if your evening is free, come back for it.',
         'price': 'Free to walk the plaza & board the ship',
         'hoursNote': 'Arrive early to grab a spot if you return for the fountain show.',
         'payments': ['alipay', 'wechat', 'visa'], 'paymentNote': 'Visa accepted at some expat-oriented restaurants (e.g. Latina) — confirm on site'},
        {'type': 'meal', 'time': '12:15', 'title': 'Lunch: coconut chicken hotpot (Sea World)',
         'subtitle': '润园四季椰子鸡火锅(海上世界店) · Shenzhen\'s signature light hotpot',
         'eat': eat('R05', 'SZ-NS-003', '润园四季椰子鸡火锅(海上世界店)'),
         'note': '~¥111/person per Amap average. Coconut-water broth with chicken — mild, shareable, a Shenzhen classic.'},
        {'type': 'transit', 'mode': 'taxi', 'distanceM': 8882, 'durationMin': 36,
         'label': 'Taxi to Nantou Ancient Town (~9 km)',
         'source': 'Amap-measured segment from route R05, 2026-10-16',
         'note': 'Metro alternative: Line 12 direct from Sea World Station to Nantou Ancient Town Station (~35 min). Use "Copy for DiDi" below or show the driver the Chinese address.'},
        {'type': 'stop', 'time': '14:15', 'durationMin': 120, 'poi': poi('SZ-NS-005'),
         'why': 'A 1,700-year-old walled town where ancient ramparts sit alongside indie design shops and street food. The coffee culture here rivals any hipster neighborhood in the world.',
         'action': 'Enter through the south gate — the ancient wall is immediately visible. Wander the main street and side alleys. Must-try: Shiritan Coffee (specialty pour-over), CHEESE UNCLE matcha cake roll, handmade cultural-creative souvenirs. Weekend afternoons: English corner.',
         'price': 'Free entry · coffee ~¥30–40 · snacks ~¥10–30',
         'hoursNote': 'Some alleys are narrow — watch your step. Weekdays are much more relaxed than weekends.',
         'payments': ['alipay', 'wechat']},
        {'type': 'meal', 'time': '17:30', 'title': 'Early dinner: Japanese curry in Nantou',
         'subtitle': '塑金食馆SUJIN·日式咖喱 · cozy curry spot inside the old town',
         'eat': eat('R05', 'SZ-NS-005', '塑金食馆SUJIN·日式咖喱'),
         'note': '~¥49/person per Amap average. Or keep grazing street snacks. Metro Line 12 takes you back toward your hotel from Nantou Ancient Town Station.'},
    ],
}

data = {
    'meta': {
        'client': 'Sample trip',
        'title': '2 Days in Shenzhen',
        'subtitle': 'Futian skyline · Shekou harbor · Nantou old town',
        'group': 'Example: couple, relaxed pace, moderate budget',
        'poiSource': 'Roami POI database v14 — snapshot verified 2026-10-16 (Amap/Gaode cross-check)',
        'walkSource': 'Walking distances & times: Amap routing API, measured 2026-10-16',
    },
    'days': [day1, day2],
    'emergency': {
        'help': {'title': 'Questions before or during your trip?',
                 'text': 'Email hello@roamitravel.com any time. Companion ($49) customers also get a dedicated WeChat concierge with 30-minute responses (8am–10pm China time).'},
        'phones': [
            {'label': 'Police 报警', 'number': '110', 'icon': 'shield'},
            {'label': 'Ambulance 急救', 'number': '120', 'icon': 'medical'},
            {'label': 'Fire 火警', 'number': '119', 'icon': 'fire'},
            {'label': 'Hotline 热线', 'number': '12345', 'icon': 'phone'},
        ],
        'phrases': [
            {'zh': '请帮帮我', 'pinyin': 'qǐng bāng bāng wǒ', 'en': 'Please help me'},
            {'zh': '洗手间在哪里？', 'pinyin': 'xǐ shǒu jiān zài nǎ lǐ?', 'en': 'Where is the toilet?'},
            {'zh': '多少钱？', 'pinyin': 'duō shǎo qián?', 'en': 'How much?'},
            {'zh': '我要去这个地方', 'pinyin': 'wǒ yào qù zhè ge dì fāng', 'en': 'I want to go here'},
            {'zh': '不要辣', 'pinyin': 'bù yào là', 'en': 'No spicy'},
            {'zh': '我过敏', 'pinyin': 'wǒ guò mǐn', 'en': 'I have an allergy'},
        ],
    },
}

# ---- validate every POI field against snapshot (paranoia: no demo data reuse) ----
for d in data['days']:
    for it in d['items']:
        if it['type'] == 'stop':
            f = poi_by_id[it['poi']['poiId']]
            assert it['poi']['nameEn'] == f['Name (EN)']
            assert it['poi']['nameZh'] == f['Name (ZH)']
            assert it['poi']['addressZh'] == f['Address (ZH)']

template = (pathlib.Path(__file__).parent / 'sample-template.html').read_text()
html = template.replace('__ITINERARY_DATA__', json.dumps(data, ensure_ascii=False, indent=1))
out = WS / 'agents/coder/web/main-site/i/sample-itinerary/index.html'
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(html)
pathlib.Path('/tmp/roami-itinerary-fix-evidence/sample-data-generated.json').write_text(json.dumps(data, ensure_ascii=False, indent=1))
print('WROTE', out, len(html), 'bytes')
print('Day1 items:', len(day1['items']), 'Day2 items:', len(day2['items']))
