"""Run against a temporary Chromium profile: python tests/browser_smoke.py."""
import json
import os
import struct
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

EXTENSION = Path(__file__).resolve().parents[1] / 'extension'
TILES = 'https://t0.tianditu.gov.cn/**'
SEARCH = 'https://api.tianditu.gov.cn/v2/search*'
TOKEN = 'synthetic-key-for-qa'
TAN = (116.397475, 39.908692)
PAGE = b'''<!doctype html><meta charset="utf-8"><title>Geolocation test</title>
<script>
window.latest = () => new Promise(resolve => navigator.geolocation.getCurrentPosition(
    p => resolve([p.coords.latitude, p.coords.longitude]), e => resolve([e.code]), {timeout: 4000}));
if (location.search === '?early') window.early = window.latest();
</script>'''


def make_tile(rgba):
    def chunk(kind, data):
        return (struct.pack('!I', len(data)) + kind + data +
                struct.pack('!I', zlib.crc32(kind + data)))

    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('!IIBBBBB', 256, 256, 8, 6, 0, 0, 0)) +
            chunk(b'IDAT', zlib.compress((b'\x00' + bytes(rgba) * 256) * 256)) + chunk(b'IEND', b''))


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        if self.path == '/blocked':
            self.send_header('Permissions-Policy', 'geolocation=()')
        self.end_headers()
        self.wfile.write(PAGE)

    def log_message(self, *args):
        pass


def main():
    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    Thread(target=server.serve_forever, daemon=True).start()
    origin = f'http://127.0.0.1:{server.server_port}'
    with TemporaryDirectory(prefix='location-qa-') as profile, sync_playwright() as playwright:
        options = {'channel': os.getenv('LOCATION_QA_CHANNEL', 'chromium')}
        if executable := os.getenv('LOCATION_QA_EXECUTABLE'):
            options['executable_path'] = executable
        context = playwright.chromium.launch_persistent_context(
            profile, headless=True, geolocation={'latitude': 1, 'longitude': 2},
            args=[f'--disable-extensions-except={EXTENSION}', f'--load-extension={EXTENSION}',
                  '--enable-unsafe-swiftshader'], **options,
        )
        context.set_default_timeout(8000)
        try:
            live_token = os.getenv('LOCATION_QA_TIANDITU_KEY')
            tile_layers = set()
            search_requests = []
            failed = {'tiles': False, 'search': False}
            background = make_tile((205, 228, 215, 255))
            labels = make_tile((0, 0, 0, 0))

            def tiles(route):
                params = parse_qs(urlsplit(route.request.url).query)
                layer = params['LAYER'][0]
                tile_layers.add(layer)
                assert params['tk'][0] == TOKEN and params['TILEMATRIXSET'] == ['w']
                assert 1 <= int(params['TILEMATRIX'][0]) <= (19 if layer == 'cva' else 18)
                if failed['tiles']:
                    # Authentication rejections may be HTML or JSON instead of image tiles.
                    route.fulfill(status=403, body='Invalid key or permission')
                else:
                    route.fulfill(body=background if layer in ('vec', 'img') else labels,
                                  content_type='image/png', headers={'Access-Control-Allow-Origin': '*'})

            def search(route):
                params = parse_qs(urlsplit(route.request.url).query)
                request = json.loads(params['postStr'][0])
                assert params['tk'][0] == TOKEN and request['queryType'] == 1
                term = request['keyWord']
                search_requests.append(term)
                if failed['search']:
                    route.fulfill(status=403, body='Invalid key or permission')
                    return
                pois = [
                    {'name': '天安门', 'address': '北京市东城区', 'lonlat': f'{TAN[0]},{TAN[1]}'},
                    {'name': '<script>测试文本</script>', 'address': '北京市', 'lonlat': '116.401,39.901'},
                    {'name': '无效坐标', 'lonlat': '116.4,not-a-number'},
                ] if '天安门' in term else []
                route.fulfill(json={'status': {'infocode': 1000}, 'pois': pois},
                              headers={'Access-Control-Allow-Origin': '*'})

            if not live_token:
                context.route(TILES, tiles)
                context.route(SEARCH, search)
            popup = context.new_page()
            popup_errors = []
            popup.on('pageerror', lambda err: popup_errors.append(str(err)))
            popup.goto('chrome://extensions/')
            item = popup.locator('extensions-item').filter(has_text='坐标定位模拟器')
            extension_id = item.get_attribute('id')
            assert extension_id
            popup.goto(f'chrome-extension://{extension_id}/popup.html')
            latitude, longitude = popup.locator('#latitude'), popup.locator('#longitude')
            apply = popup.get_by_role('button', name='保存并启用')
            latitude.fill('91')
            apply.click()
            assert latitude.get_attribute('aria-invalid') == 'true'
            assert popup.locator('#status-text').inner_text() == '正在使用正常定位'

            context.grant_permissions(['geolocation'], origin=origin)
            page = context.new_page()
            page_errors = []
            page.on('pageerror', lambda err: page_errors.append(str(err)))
            page.goto(origin + '/?early')
            assert page.evaluate('window.early') == [1, 2]

            choose_center = popup.get_by_role('button', name='选中地图中心')
            token_input = popup.locator('#provider-token')
            search_input = popup.get_by_role('searchbox', name='搜索地名')
            search_button = popup.get_by_role('button', name='搜索', exact=True)
            expect(search_input).to_be_disabled()
            expect(token_input).to_be_visible()
            token_input.fill(live_token or TOKEN)
            popup.get_by_role('button', name='保存 Key').click()
            expect(choose_center).to_be_enabled(timeout=18000)
            canvas = popup.locator('.maplibregl-canvas')
            canvas.click(position={'x': 100, 'y': 68})
            expect(popup.locator('.picked-pin')).to_be_visible()
            assert -90 <= float(latitude.input_value()) <= 90
            assert -180 <= float(longitude.input_value()) <= 180
            assert page.evaluate('window.latest()') == [1, 2]
            choose_center.click()
            assert abs(float(latitude.input_value()) - 35) < 1e-5
            assert abs(float(longitude.input_value()) - 104) < 1e-5

            search_input.fill('北京 天安门')
            search_button.click()
            choices = popup.locator('#place-results button')
            expect(choices.first).to_be_visible(timeout=12000)
            if not live_token:
                assert search_requests == ['北京 天安门']
                expect(choices).to_have_count(2)
                assert '<script>测试文本</script>' in choices.nth(1).inner_text()
                expect(popup.locator('#place-results script')).to_have_count(0)
            choices.first.click()
            expect(popup.locator('#search-message')).to_contain_text('已选')
            picked = [float(latitude.input_value()), float(longitude.input_value())]
            if not live_token:
                assert picked == list(reversed(TAN))
            assert page.evaluate('window.latest()') == [1, 2]
            apply.click()
            page.wait_for_function('async p => JSON.stringify(await window.latest()) === JSON.stringify(p)', arg=picked)
            popup.get_by_role('button', name='卫星').click()
            expect(popup.get_by_role('button', name='卫星')).to_have_attribute('aria-pressed', 'true')
            expect(choose_center).to_be_enabled(timeout=18000)
            choose_center.click()
            assert abs(float(latitude.input_value()) - picked[0]) < 1e-5
            assert abs(float(longitude.input_value()) - picked[1]) < 1e-5
            if not live_token:
                assert tile_layers == {'vec', 'cva', 'img', 'cia'}
            if screenshot := os.getenv('LOCATION_QA_SCREENSHOT'):
                popup.locator('main').screenshot(path=screenshot)

            page.evaluate('''() => {
                window.updates = [];
                window.wid = navigator.geolocation.watchPosition(p =>
                    window.updates.push([p.coords.latitude, p.coords.longitude]));
            }''')
            page.wait_for_function('window.updates.length > 0')

            def set_point(lat, lon):
                latitude.fill(str(lat))
                longitude.fill(str(lon))
                apply.click()
                popup.wait_for_function('point => document.querySelector("#active-point").textContent === point',
                                        arg=f'{lat}, {lon}')

            set_point(39.9042, 116.4074)
            page.wait_for_function('JSON.stringify(window.updates.at(-1)) === "[39.9042,116.4074]"')
            assert page.evaluate('window.latest()') == [39.9042, 116.4074]
            other_tab = context.new_page()
            other_tab.goto(origin + '/?early')
            assert other_tab.evaluate('window.early') == [39.9042, 116.4074]
            set_point(0, -180)
            page.wait_for_function('JSON.stringify(window.updates.at(-1)) === "[0,-180]"')
            assert other_tab.evaluate('window.latest()') == [0, -180]

            blocked = context.new_page()
            blocked.goto(origin + '/blocked')
            assert blocked.evaluate('window.latest()') == [1]
            assert blocked.evaluate('''() => new Promise(resolve => {
                window.addEventListener('fake-location:state:v1', e => resolve(JSON.parse(e.detail).point), {once:true});
                window.dispatchEvent(new CustomEvent('fake-location:request:v1', {detail:100}));
            })''') is None
            assert not page.evaluate('typeof chrome.storage !== "undefined"')

            page.evaluate('navigator.geolocation.clearWatch(window.wid)')
            count = page.evaluate('window.updates.length')
            popup.reload()
            expect(latitude).to_have_value('0')
            expect(longitude).to_have_value('-180')
            expect(search_input).to_be_enabled()
            expect(popup.get_by_role('button', name='卫星')).to_have_attribute('aria-pressed', 'true')
            popup.get_by_role('button', name='恢复正常定位').click()
            page.wait_for_function('async () => JSON.stringify(await window.latest()) === "[1,2]"')
            assert page.evaluate('window.updates.length') == count
            assert not page_errors, json.dumps(page_errors)
            assert not popup_errors, json.dumps(popup_errors)
            print('PASS: street/satellite layers, place search, safe result rendering, map picking, explicit apply, '
                  'tab sync, permission policies, persistence, and restore', flush=True)

            if not live_token:
                search_input.fill('没有结果的名称')
                search_button.click()
                expect(popup.locator('#search-message')).to_contain_text('没有找到地点')
                failed['search'] = True
                search_button.click()
                expect(popup.locator('#search-message')).to_contain_text('搜索不可用')
                failed['tiles'] = True
                popup.reload()
                expect(popup.get_by_role('button', name='重试')).to_be_visible(timeout=15000)
                expect(choose_center).to_be_disabled()
                set_point('0.0000001', '-0.0000002')
                popup.reload()
                expect(latitude).to_have_value('0.0000001')
                expect(longitude).to_have_value('-0.0000002')
                expect(popup.get_by_role('button', name='重试')).to_be_visible(timeout=15000)
                failed['tiles'] = False
                popup.get_by_role('button', name='重试').click()
                expect(choose_center).to_be_enabled(timeout=15000)
                print('PASS: empty/error search responses, rejected tiles, manual input, and retry recovery', flush=True)
        finally:
            context.close()
            server.shutdown()


if __name__ == '__main__':
    main()
