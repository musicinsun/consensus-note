"""Update the Paradise page from public disclosures and tourism statistics."""

import argparse
import calendar
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
from io import BytesIO
import json
import os
from pathlib import Path
import re
from urllib.parse import urlencode, unquote
from urllib.request import Request, urlopen
from zipfile import BadZipFile
from zoneinfo import ZoneInfo

from lxml import html
from openpyxl import load_workbook


DATA = Path(__file__).with_name('paradise-data.js')
FIRST_MONTH = '2016-12'
PREFIX = 'window.PARADISE = '
DART = 'https://dart.fss.or.kr'
DISCLOSURES = 'https://samara.kr/company/00171265/disclosures'
TOURAZ = 'https://touraz.kr/fnct/ps/statistics/ajax/getTTBList'
DATALAB = 'https://datalab.visitkorea.or.kr'
REGION_API = 'https://apis.data.go.kr/B551011/DataLabService/metcoRegnVisitrDDList'
REGIONS = {'서울': 'seoul', '부산': 'busan', '인천': 'incheon', '제주': 'jeju'}
MONTH = re.compile(r'\d{4}-(?:0[1-9]|1[0-2])')
DROP_LABEL = re.compile(r'테이블\s*드[랍롭]\s*액')


def download(url, params=None):
    if params:
        url += '?' + urlencode(params)
    req = Request(url, headers={'User-Agent': 'Consensus Note public statistics tracker / 1.0'})
    with urlopen(req, timeout=20) as response:
        return response.read()


def month_after(month, offset):
    year, number = map(int, month.split('-'))
    next_year, new_number = divmod(year * 12 + number - 1 + offset, 12)
    return f'{next_year:04d}-{new_number + 1:02d}'


def date_range(first, last):
    while first <= last:
        yield first
        first = month_after(first, 1)


def element_text(element):
    return ' '.join(' '.join(element.itertext()).split())


def parse_disclosure(document, receipt):
    rows = [[element_text(cell) for cell in tr.xpath('./td|./th')] for tr in document.xpath('.//tr')]
    rows = [row for row in rows if row]
    table = next((row for row in rows if re.fullmatch(r'[-\s]*테이블(?:\s*매출액)?', row[0])), None)
    if not table:
        return None
    month = None
    for row in rows:
        if len(row) >= 4 and row[0] == '당기실적' and re.fullmatch(r'\d{4}-\d{2}-\d{2}', row[1]):
            if not row[3].startswith(row[1][:7]):
                return None
            month = row[1][:7]
            break
        for field in row:
            match = re.search(r'당기실적\s*\(\s*(\d{2,4})\s*년\s*(\d{1,2})\s*월\s*\)?$', field)
            if match:
                year, number = map(int, match.groups())
                month = f'{year if year >= 2000 else year + 2000:04d}-{number:02d}'
                break
        if month:
            break
    note = next((field for row in rows for field in row if DROP_LABEL.search(field) and '당기실적' in field), '')
    drop_part = re.search(r'당기\s*실적(.*?)당기\s*누[계적]', note)
    if not month or not drop_part:
        raise ValueError('월별 공시에서 기준월이나 드롭액 구간을 확인할 수 없습니다.')
    drop_text = re.sub(r'\([^)]*\)|[-+]?\d+(?:\.\d+)?\s*%', ' ', drop_part[1])
    counts = re.findall(r'(?<![\d,.])(?:\d{1,3}(?:,\d{3})+|\d+)(?![\d,.])', drop_text)
    if len(counts) != 3 or len(table) not in (6, 8):
        raise ValueError('월별 공시의 표 구조를 확인해 주세요.')
    sales = [int(value.replace(',', '').replace('.', '')) for value in table[1:3]]
    drops = [int(value.replace(',', '')) for value in counts[:2]]
    if not all(0 <= revenue <= drop and drop > 0 for revenue, drop in zip(sales, drops)):
        raise ValueError('공시의 테이블 매출 또는 드롭액을 확인해 주세요.')
    revised = bool(re.search(r'전기실적.{0,75}?확정.{0,60}?재조정', re.split(r'상기\s*실적', note, maxsplit=1)[-1]))
    correction = '정정신고(보고)' in re.sub(r'\s+', '', element_text(document))
    return {'month': month, 'receipt': receipt, 'current': [drops[0], sales[0]],
            'previous': [drops[1], sales[1]], 'revised': revised, 'correction': correction}


def casino_release(receipt):
    try:
        landing = download(f'{DART}/dsaf001/main.do', {'rcpNo': receipt}).decode('utf-8', 'replace')
        document = re.search(r'viewDoc\("' + receipt + r'",\s*"(\d+)",\s*"0",\s*"0",\s*"0",\s*"HTML"', landing)
        if not document:
            raise ValueError('DART 원문 문서 번호가 없습니다.')
        viewer = download(f'{DART}/report/viewer.do', {'rcpNo': receipt, 'dcmNo': document[1], 'eleId': 0, 'offset': 0, 'length': 0, 'dtd': 'HTML'})
        return parse_disclosure(html.fromstring(viewer), receipt)
    except (OSError, ValueError):
        mirror = html.fromstring(download(f'https://samara.kr/disclosure/{receipt}'))
        docs = mirror.xpath('//*[@class="doc"]')
        return parse_disclosure(docs[0], receipt) if docs else None


def update_casino(stored):
    index = html.fromstring(download(DISCLOSURES))
    cutoff = month_after(stored[-1][0], -3).replace('-', '')
    receipts = []
    for row in index.xpath('//tr[@data-t="earnings_prelim"]'):
        urls = row.xpath('.//a[starts-with(@href,"/disclosure/")]/@href')
        if not urls or '영업(잠정)실적' not in element_text(row):
            continue
        receipt = urls[0].rsplit('/', 1)[-1]
        if re.fullmatch(r'\d{14}', receipt) and receipt[:6] >= cutoff:
            receipts.append(receipt)
    if not receipts:
        raise ValueError('파라다이스 최근 공시 목록에 월별 후보가 없습니다.')

    def try_release(receipt):
        try:
            return casino_release(receipt)
        except (OSError, ValueError):
            print(f'공시 {receipt} 수집 실패. 해당 수치는 기존 기록을 유지합니다.')
            return None

    releases = defaultdict(list)
    with ThreadPoolExecutor(max_workers=5) as pool:
        for release in pool.map(try_release, sorted(set(receipts))):
            if release:
                releases[release['month']].append(release)
    if not releases:
        raise ValueError('파라다이스 월별 공시를 읽을 수 없습니다.')

    records = {row[0]: row for row in stored}
    for month, choices in sorted(releases.items()):
        if month < FIRST_MONTH:
            continue
        current = choices[-1]
        newer_month = releases.get(month_after(month, 1))
        following = newer_month[-1] if newer_month else None
        source, key = current, 'current'
        if following and following['revised'] and not (current['correction'] and current['receipt'][:8] >= following['receipt'][:8]):
            source, key = following, 'previous'
        saved = records.get(month)
        if saved and key == 'previous' and any(choice['correction'] and choice['receipt'][:8] >= source['receipt'][:8] for choice in choices):
            continue
        if saved and source['receipt'] < saved[3]:
            continue
        records[month] = [month, *source[key], source['receipt']]
    return [records[month] for month in sorted(records)]


def official_inbound(workbook_bytes):
    workbook = load_workbook(BytesIO(workbook_bytes), read_only=True, data_only=True)
    try:
        headers, totals = workbook['입국'].iter_rows(min_row=3, max_row=4, values_only=True)
        if str(totals[0]).strip().upper() != 'G.TOTAL':
            raise ValueError('한국관광통계의 입국 합계 행을 찾을 수 없습니다.')
        inbound = {}
        for name, value in zip(headers, totals):
            match = re.fullmatch(r'(\d{4})\.(\d{1,2})월', str(name).strip())
            if match and isinstance(value, (int, float)) and value > 0:
                month = f'{match[1]}-{int(match[2]):02d}'
                if month >= FIRST_MONTH:
                    inbound[month] = int(value)
        return inbound
    finally:
        workbook.close()


def update_inbound(stored):
    listing = json.loads(download(TOURAZ, {'page': 1, 'pageCD': 'index', 'listCount': 15,
                                           'trendCd': 'KNOWLEDGE_CTGRY_6_1', 'ctgrySclsCd': 'KNOWLEDGE_CTGRY_6_1'}))
    bulletins = []
    for item in listing['list']:
        match = re.fullmatch(r'(\d{4})년\s*(\d{1,2})월\s*한국관광통계\s*공표', item.get('clctTtl', '').strip())
        bbs = re.fullmatch(r'(\d+)_1127', item['bbsSeq'])
        if match and bbs:
            bulletins.append((f'{match[1]}-{int(match[2]):02d}', bbs[1]))
    if not bulletins:
        raise ValueError('한국관광통계 최신 공표 목록을 확인할 수 없습니다.')
    month, bulletin = max(bulletins)
    if month < stored[-1][0]:
        raise ValueError('공표 목록이 마지막 저장 월보다 오래되었습니다.')
    post = html.fromstring(download(f'{DATALAB}/site/portal/ex/bbs/View.do', {'bcIdx': bulletin, 'cbIdx': 1127}))
    filename = '전체국가통계_' + month.replace('-', '') + '.xlsx'
    for link in post.xpath('//a[@onclick]'):
        if filename != element_text(link):
            continue
        file_id = re.search(r"'([a-f0-9-]+\.xlsx)'\)", link.get('onclick', ''), re.I)
        if file_id:
            source = download(f'{DATALAB}/common/board/Download.do', {'bcIdx': bulletin, 'cbIdx': 1127, 'streFileNm': file_id[1]})
            values = official_inbound(source)
            if month not in values or len(values) < 100 or max(values) != month:
                raise ValueError('입국통계 자료에서 기준월과 전체 시계열을 확인할 수 없습니다.')
            if sum(old_month in values for old_month, _ in stored) < len(stored) - 2:
                raise ValueError('입국통계 자료의 기존 기간과 새 기간이 일치하지 않습니다.')
            return sorted((dict(stored) | values).items())
    raise ValueError('한국관광통계의 전체국가통계 첨부파일을 확인할 수 없습니다.')


def region_daily(month, api_key):
    year, number = map(int, month.split('-'))
    last = calendar.monthrange(year, number)[1]
    params = {'MobileOS': 'ETC', 'MobileApp': 'ConsensusNote', '_type': 'json', 'serviceKey': unquote(api_key),
              'startYmd': f'{year:04d}{number:02d}01', 'endYmd': f'{year:04d}{number:02d}{last:02d}', 'numOfRows': 2000}
    data = []
    page = 1
    while True:
        try:
            result = json.loads(download(REGION_API, {**params, 'pageNo': page}))
            response = result['response']
        except (OSError, ValueError, KeyError) as exc:
            # The request URL includes a secret. Keep it out of job logs.
            raise ValueError(f'{month} 지역 API 응답을 읽을 수 없습니다 ({type(exc).__name__}).') from None
        code = str(response['header']['resultCode'])
        if code == '03':
            return []
        if code not in ('0', '00', '0000'):
            raise ValueError(f'{month} 지역 API 오류 코드 {code}.')
        body = response['body']
        total = int(body['totalCount'])
        if not total:
            return []
        items = body.get('items') or {}
        batch = items.get('item', [])
        data.extend(batch if isinstance(batch, list) else [batch])
        if len(data) >= total:
            return data
        if not batch or page > 10:
            raise ValueError(f'{month} 지역 API 페이지를 모두 받지 못했습니다.')
        page += 1


def region_monthly(rows, month):
    year, number = map(int, month.split('-'))
    last = calendar.monthrange(year, number)[1]
    dates = {f'{year:04d}{number:02d}{day:02d}' for day in range(1, last + 1)}
    by_region = defaultdict(dict)
    for item in rows:
        area_name = item.get('areaNm', '')
        kind = str(item.get('touDivNm', ''))
        area = next((value for prefix, value in REGIONS.items() if area_name.startswith(prefix)), None)
        timestamp = str(item.get('baseYmd', ''))
        if not area or '외국인' not in kind or timestamp not in dates:
            continue
        amount = item.get('touNum')
        if amount is None or not re.fullmatch(r'\d+(?:\.\d+)?', str(amount)):
            continue
        amount = Decimal(str(amount))
        if timestamp in by_region[area] and by_region[area][timestamp] != amount:
            raise ValueError(f'{month} 지역 API 값이 중복됩니다.')
        by_region[area][timestamp] = amount
    return {area: int(sum(daily.values()).quantize(Decimal('1'), rounding=ROUND_HALF_UP))
            for area, daily in by_region.items() if daily.keys() == dates}


def update_regions(stored, api_key, requested_start, current_month):
    latest = max((month for rows in stored.values() for month, _ in rows), default=None)
    last = month_after(current_month, -1)
    start = requested_start or (month_after(latest, -2) if latest else FIRST_MONTH)
    records = {region: dict(rows) for region, rows in stored.items()}

    def fetch_month(month):
        return month, region_monthly(region_daily(month, api_key), month)

    with ThreadPoolExecutor(max_workers=3) as pool:
        for month, result in pool.map(fetch_month, date_range(start, last)):
            for region, count in result.items():
                records[region][month] = count
    if not any(records.values()):
        raise ValueError('지역 API에서 일자 전체가 확인된 월 자료가 없습니다.')
    return {region: sorted(rows.items()) for region, rows in records.items()}


def read_data():
    text = DATA.read_text(encoding='utf-8').strip()
    if not text.startswith(PREFIX) or not text.endswith(';'):
        raise ValueError('paradise-data.js 형식을 확인해 주세요.')
    return json.loads(text[len(PREFIX):-1])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--region-start', help='지역 통계 재수집 시작월 (YYYY-MM)')
    args = parser.parse_args()
    current_month = datetime.now(ZoneInfo('Asia/Seoul')).strftime('%Y-%m')
    if args.region_start and (not MONTH.fullmatch(args.region_start) or not FIRST_MONTH <= args.region_start < current_month):
        parser.error(f'지역 시작월은 {FIRST_MONTH}부터 지난달 사이의 YYYY-MM이어야 합니다.')

    data = read_data()
    jobs = [('카지노', 'casino', update_casino, (data['casino'],)),
            ('전국 입국', 'inbound', update_inbound, (data['inbound'],))]
    api_key = os.environ.get('KTO_DATALAB_API_KEY', '').strip()
    if api_key:
        jobs.append(('지역 방문', 'regions', update_regions, (data['regions'], api_key, args.region_start, current_month)))
    else:
        print('지역 방문 갱신은 KTO_DATALAB_API_KEY 등록 후 실행됩니다.')

    errors = 0
    with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
        pending = [(title, key, pool.submit(job, *params)) for title, key, job, params in jobs]
        for title, key, task in pending:
            try:
                data[key] = task.result()
                print(f'{title} 확인 완료')
            except (OSError, ValueError, KeyError, BadZipFile, TypeError) as exc:
                errors += 1
                message = type(exc).__name__ if key == 'regions' else str(exc)
                print(f'::warning::{title} 갱신 실패 ({message}). 기존 수치를 유지합니다.')
    if errors == len(jobs):
        raise SystemExit('모든 데이터 출처의 갱신에 실패했습니다.')
    text = PREFIX + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n'
    temporary = DATA.with_suffix('.tmp')
    temporary.write_text(text, encoding='utf-8')
    temporary.replace(DATA)


if __name__ == '__main__':
    main()
