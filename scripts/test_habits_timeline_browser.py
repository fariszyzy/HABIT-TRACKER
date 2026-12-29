"""Browser regressions for Habits and Timeline. Run against a local Vite preview."""

import argparse
from datetime import datetime, timezone
import json
import re
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('url', help='Local Vite preview URL')
parser.add_argument('--smoke', action='store_true', help='Run Chromium at 375 px in light mode')
parser.add_argument('--screenshots', action='store_true', help='Capture the folio in the system temporary directory')
args = parser.parse_args()
base = args.url.rstrip('/') + '/'
screenshots = Path(tempfile.mkdtemp(prefix='eqaa-browser-')) if args.screenshots else None
seed = r"""(theme) => {
 const localKey = date => [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
 const date = new Date(2026, 11, 28, 12), today=localKey(date);
 const offset = n => { const d=new Date(date);d.setDate(d.getDate()+n);return localKey(d) };
 const h=(id,title,color,order)=>({id,title,color,order,note:'',habitType:'build',icon:'target',cadenceType:'daily',everyOtherOffset:0,weekdays:[],intervalDays:2,durationType:'custom',startDate:offset(-20),endDate:offset(12),reminderTime:'',archived:false});
 const habits=[h('alpha','Alpha','#E0432C',0),h('beta','Beta','#1C1917',1),
   {...h('upcoming','Upcoming','#2557D6',2),startDate:offset(2)},
   {...h('archived','Archived','#4338CA',3),archived:true}];
 const save=(k,v)=>localStorage.setItem('iqa_'+k+'_v1',JSON.stringify(v));
 save('habits',habits);
 save('logs', {['alpha_'+offset(-2)]:true,['beta_'+offset(-2)]:true});
 save('excuses',{}); save('log_notes',{}); save('day_notes',{[offset(-2)]:'Phase 4A journal'});
 localStorage.setItem('iqa_theme_mode_v1', theme);
 window.fixture={today,prev:offset(-1),habitColors:Object.fromEntries(habits.map(h=>[h.title,h.color]))};
}"""

def no_overflow(p):
    dimensions = p.evaluate("() => [innerWidth,document.documentElement.scrollWidth,...[...document.querySelectorAll('.eq-main,[role=dialog]')].map(e=>e.scrollWidth-e.clientWidth)]")
    assert dimensions[0] == dimensions[1] and max(dimensions[2:], default=0)<=0, dimensions

def boxes(loc):
    return loc.evaluate_all("(els)=>els.map(e=>{const b=e.getBoundingClientRect();return {x:b.x,y:b.y,width:b.width,height:b.height,touch:getComputedStyle(e).touchAction}})")

def gap(bb):
    bb=sorted(bb,key=lambda b:b['x'])
    return min(b['x']-a['x']-a['width'] for a,b in zip(bb,bb[1:]))

def weekly_gap(bb):
    rows = {}
    for box in bb:
        rows.setdefault(box['y'], []).append(box)
    ys = sorted(rows)
    horizontal = [gap(row) for row in rows.values() if len(row) > 1]
    vertical = [b - a - max(box['height'] for box in rows[a]) for a, b in zip(ys, ys[1:])]
    return min(horizontal + vertical)

def target(b):
    assert b['width']>=44 and b['height']>=44 and b['touch']=='manipulation', b

def tap(p,b):
    p.touchscreen.tap(b['x']+b['width']/2,b['y']+b['height']/2)

def close(p):
    p.get_by_role('button',name='إغلاق',exact=True).last.click()

def habits(p,width):
    row=p.get_by_test_id('habit-row-alpha')
    no_overflow(p)
    btn=p.get_by_test_id('habit-toggle-alpha')
    beta=p.get_by_test_id('habit-toggle-beta')
    rb=boxes(btn)[0]
    target(rb)
    weekly=boxes(row.locator('.eq-h-cell'))
    assert len(weekly)==7 and weekly_gap(weekly)>=4, weekly
    for b in weekly: target(b)

    # Two taps at previously sampled neighboring day centers, with a real rerender in between.
    f=p.evaluate('fixture')
    prev=p.get_by_test_id('habit-cell-alpha-'+f['prev'])
    current=p.get_by_test_id('habit-cell-alpha-'+f['today'])
    prev.scroll_into_view_if_needed()
    days=boxes(row.locator('.eq-h-cell'))
    a, b=boxes(prev)[0], boxes(current)[0]
    tap(p,a); tap(p,b)
    expect(prev).to_have_attribute('aria-pressed','true')
    expect(current).to_have_attribute('aria-pressed','true')
    assert days==boxes(row.locator('.eq-h-cell')), 'weekly hitboxes moved'
    tap(p,a); tap(p,b)
    expect(current).to_have_attribute('aria-pressed','false')

    pending=p.get_by_role('button',name=re.compile('متبقية اليوم'))
    pending.click()
    beta.scroll_into_view_if_needed()
    a,b=boxes(btn)[0],boxes(beta)[0]
    tap(p,a); tap(p,b)
    expect(btn).to_have_attribute('aria-pressed','true')
    expect(beta).to_have_attribute('aria-pressed','true')
    assert (a,b)==(boxes(btn)[0],boxes(beta)[0]), 'pending row moved'
    p.get_by_role('button',name='الكل',exact=True).click()
    pending.click()
    expect(btn).to_have_count(0)
    expect(beta).to_have_count(0)
    p.get_by_role('button',name='الكل',exact=True).click()
    btn.click(); beta.click()
    p.get_by_role('button',name='ترتيب العادات').click()
    p.get_by_role('button',name='الأعلى التزاماً').click()
    beta.scroll_into_view_if_needed()
    a,b=boxes(btn)[0],boxes(beta)[0]
    tap(p,b); tap(p,a)
    expect(btn).to_have_attribute('aria-pressed','true')
    expect(beta).to_have_attribute('aria-pressed','true')
    assert (a,b)==(boxes(btn)[0],boxes(beta)[0]), 'rate-sorted row moved'
    btn.click()
    p.get_by_role('button',name='تفاصيل اليوم').click()
    drawer=p.get_by_test_id('day-detail-drawer')
    top=drawer.get_by_test_id('day-drawer-item-alpha').locator('.eq-h-dh-top')
    dbuttons=top.locator('button')
    top.scroll_into_view_if_needed()
    for b in boxes(dbuttons): target(b)
    d=boxes(dbuttons)
    assert len(d)==4 and abs(gap(d[1:])-4)<.025, d
    tap(p,d[0]); tap(p,d[2])
    expect(drawer.get_by_test_id('day-drawer-toggle-alpha')).to_have_attribute('aria-pressed','true')
    expect(drawer.get_by_test_id('day-drawer-freeze-alpha')).to_be_disabled()
    expect(drawer.get_by_test_id('day-drawer-note-input-alpha')).to_be_visible()
    assert d==boxes(dbuttons), 'drawer action shifted on completion'
    tap(p,d[2]); tap(p,d[3])
    expect(p.get_by_test_id('habit-title-input')).to_have_value('Alpha')
    close(p)
    p.get_by_role('button',name='تفاصيل اليوم').click()
    top.scroll_into_view_if_needed()
    d=boxes(dbuttons)
    tap(p,d[0]); tap(p,d[1]); tap(p,d[2])
    expect(drawer.get_by_test_id('day-drawer-freeze-alpha')).to_have_attribute('aria-pressed','true')
    expect(drawer.get_by_test_id('day-drawer-note-input-alpha')).to_be_visible()
    no_overflow(p)
    close(p)
    return {'toggle':[rb['width'],rb['height']], 'weekly':[round(min(b['width'] for b in weekly),2), min(b['height'] for b in weekly),round(weekly_gap(weekly),2)],'drawer':[44,44,round(gap(d[1:]),2)],'shift':0, 'overflow':0}

def colors(p):
    new=p.get_by_role('button',name='إضافة عادة جديدة',exact=True)
    values=[]
    selected=lambda: p.get_by_test_id('habit-live-preview').evaluate("(e)=>e.style.getPropertyValue('--eq-h-color')")
    for sample, expected in [(0,'#2557D6'),(.999,'#4338CA')]:
        p.evaluate("(v)=>{Math.random=()=>v}",sample)
        new.click()
        assert selected()==expected, (sample,selected(),expected)
        values.append(selected())
        p.get_by_test_id('habit-type-quit').click()
        assert selected()=='#0F8A5F', selected()
        p.get_by_test_id('habit-type-build').click()
        assert selected()==expected, selected()
        p.get_by_test_id('habit-color-vermilion').click()
        p.get_by_test_id('habit-type-quit').click()
        assert selected()=='#E0432C', selected()
        p.get_by_test_id('habit-type-build').click()
        assert selected()=='#E0432C', selected()
        no_overflow(p)
        close(p)
    p.get_by_test_id('habit-row-alpha').locator('.eq-h-title').click()
    assert selected()=='#E0432C'
    p.get_by_test_id('habit-type-quit').click()
    assert selected()=='#E0432C'
    close(p)
    return values

def luminance(color):
    if color.startswith('#'):
        hex_color=color[1:]
        if len(hex_color)==3:
            hex_color=''.join(channel*2 for channel in hex_color)
        channels=[int(hex_color[i:i+2],16)/255 for i in (0,2,4)]
    else:
        channels=[float(value) for value in re.findall(r'\d+(?:\.\d+)?',color)[:3]]
        if color.startswith('rgb'):
            channels=[channel/255 for channel in channels]
    linear=[channel/12.92 if channel<=.04045 else ((channel+.055)/1.055)**2.4 for channel in channels]
    return sum(channel*weight for channel,weight in zip(linear,[.2126,.7152,.0722]))

def timeline(p,engine,width,theme):
    p.get_by_role('button',name='الخط الزمني',exact=True).click()
    folio='.eq-tl-folio'
    def marks(selector, prop):
        actual=p.locator(selector).evaluate_all("""(els,prop)=>els.map(e=>{
            const style=getComputedStyle(e), hex=style.getPropertyValue('--eq-tl-habit-color').trim();
            const entry=e.closest('.eq-tl-rank,.eq-tl-spine-card');
            const title=entry?.querySelector('.eq-tl-identity bdi')?.textContent
                || e.closest('.eq-tl-impact-tile')?.querySelector('bdi')?.textContent || e.getAttribute('aria-label');
            const backing=prop==='color' ? style.backgroundColor
                : e.matches('.eq-tl-track > span') ? getComputedStyle(e.parentElement).borderColor
                : style.getPropertyValue('--eq-tl-habit-backdrop').trim();
            return [hex,style[prop],title,backing];
        })""",prop)
        assert actual, selector
        palette=p.evaluate('fixture.habitColors')
        for hex,rgb,title,backing in actual:
            assert hex==palette[title], (selector,title,hex,palette)
            channels=tuple(int(hex[i:i+2],16) for i in (1,3,5))
            assert rgb==f'rgb{channels}', (selector,rgb,channels)
            lo,hi=sorted([luminance(rgb),luminance(backing)])
            assert (hi+.05)/(lo+.05)>=(4.5 if selector.endswith('strong') else 3), (selector,rgb,backing)
        return len(actual)
    spine=marks('.eq-tl-spine-card .eq-tl-habit-icon','color')
    bars=marks('.eq-tl-spine-card .eq-tl-track > span','backgroundColor')
    upcoming=p.locator('.eq-tl-spine-card[data-upcoming=true]')
    expect(upcoming.locator('.eq-tl-badge')).to_have_attribute('data-tone','rose')
    expect(upcoming.locator('.eq-tl-track')).to_have_count(0)
    no_overflow(p)
    assert p.locator(f'{folio} .eq-tl-archive-link').evaluate("(e)=>!getComputedStyle(e).getPropertyValue('--eq-tl-habit-color')")
    p.locator('#eq-tl-tab-journal').click()
    dots=marks('.eq-tl-dots > span','backgroundColor')
    no_overflow(p)
    p.locator('#eq-tl-tab-year').click()
    ranked=marks(f'{folio} .eq-tl-rank .eq-tl-habit-icon','color')
    marks(f'{folio} .eq-tl-rank .eq-tl-track > span','backgroundColor')
    marks(f'{folio} .eq-tl-rank strong','color')
    no_overflow(p)
    marks('.eq-tl-impact-icon[data-habit=true]','color')
    if screenshots and width in [375,1024]:
        p.locator(f'{folio} .eq-tl-rank').first.scroll_into_view_if_needed()
        p.screenshot(path=str(screenshots/f'{engine}-{width}-{theme}.png'))
    return {'spine':spine,'spineBars':bars,'journalDots':dots,'yearRanks':ranked}

def launch_checks():
    failures=0
    with sync_playwright() as playwright:
        for engine in ['chromium'] if args.smoke else ['chromium','webkit']:
            browser=getattr(playwright,engine).launch()
            for theme in ['light'] if args.smoke else ['light','dark']:
                for width in [375] if args.smoke else [320,375,768,1024]:
                    ctx=browser.new_context(viewport={'width':width,'height':770},is_mobile=True,
                        has_touch=True, color_scheme=theme,service_workers='block',reduced_motion='reduce')
                    ctx.route('**/*',lambda route: route.continue_() if route.request.url.startswith(base) else route.abort())
                    ctx.add_init_script('('+seed+')('+json.dumps(theme)+')')
                    p=ctx.new_page()
                    p.clock.set_fixed_time(datetime(2026,12,28,12,tzinfo=timezone.utc))
                    p.set_default_timeout(1800)
                    errors=[]
                    p.on('pageerror',lambda error:errors.append(str(error)))
                    for name, check in [
                        ('#2', lambda:habits(p,width)),
                        ('#12',lambda:colors(p)),
                        ('#14',lambda:timeline(p,engine,width,theme)),
                    ]:
                        try:
                            p.goto(base)
                            expect(p.get_by_test_id('habit-row-alpha')).to_be_visible()
                            expect(p.locator('html')).to_have_attribute('data-theme',theme)
                            result=check()
                            assert not errors, errors
                            print(engine,theme,width,name,'PASS',json.dumps(result),flush=True)
                        except Exception as exc:
                            failures+=1
                            print(engine,theme,width,name,'FAIL',repr(exc)[:600],flush=True)
                    ctx.close()
            browser.close()
    if screenshots:
        print(f'Screenshots: {screenshots}')
    return failures

if __name__ == '__main__':
    raise SystemExit(1 if launch_checks() else 0)
