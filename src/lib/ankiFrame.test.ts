import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeLowContrastText, parseCssRgba } from './ankiFrame.ts';

function relativeLuminance(r: number, g: number, b: number): number {
  const ch = (v: number) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

function contrastRatio(fgStr: string, bgStr: string): number {
  const fg = parseCssRgba(fgStr);
  const bg = parseCssRgba(bgStr);
  assert.ok(fg && bg, `Expected valid colors, got fg=${fgStr} bg=${bgStr}`);
  const a = fg.a;
  const fr = fg.r * a + bg.r * (1 - a);
  const fg_ = fg.g * a + bg.g * (1 - a);
  const fb = fg.b * a + bg.b * (1 - a);
  const l1 = relativeLuminance(fr, fg_, fb);
  const l2 = relativeLuminance(bg.r, bg.g, bg.b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function rgbChroma(colorStr: string): number {
  const parsed = parseCssRgba(colorStr);
  assert.ok(parsed, `Expected valid color, got ${colorStr}`);
  return Math.max(parsed.r, parsed.g, parsed.b) - Math.min(parsed.r, parsed.g, parsed.b);
}

interface MockElement {
  nodeType: number;
  localName: string;
  tagName: string;
  childNodes: Array<{ nodeType: number; textContent: string }>;
  parentElement: MockElement | null;
  style: {
    values: Record<string, string>;
    priorities: Record<string, string>;
    setProperty: (name: string, value: string, priority?: string) => void;
    getPropertyValue: (name: string) => string;
  };
  closest: (selector: string) => MockElement | null;
  querySelectorAll: (selector: string) => MockElement[];
  _computed: { color: string; backgroundColor: string; opacity: string };
}

function makeMockDoc(
  items: Array<{ color: string; backgroundColor?: string; opacity?: string; text?: string; tag?: string }>,
  bodyBg: string,
): { doc: Document; elements: MockElement[] } {
  const makeStyle = () => {
    const values: Record<string, string> = {};
    const priorities: Record<string, string> = {};
    return {
      values,
      priorities,
      setProperty(name: string, value: string, priority = '') {
        values[name] = value;
        priorities[name] = priority;
      },
      getPropertyValue(name: string) {
        return values[name] ?? '';
      },
    };
  };

  const body: MockElement = {
    nodeType: 1,
    localName: 'body',
    tagName: 'BODY',
    childNodes: [],
    parentElement: null,
    style: makeStyle(),
    closest: () => null,
    querySelectorAll: () => [],
    _computed: { color: 'rgb(28, 25, 23)', backgroundColor: bodyBg, opacity: '1' },
  };

  const main: MockElement = {
    nodeType: 1,
    localName: 'main',
    tagName: 'MAIN',
    childNodes: [],
    parentElement: body,
    style: makeStyle(),
    closest: () => null,
    querySelectorAll: () => elements,
    _computed: { color: 'rgb(28, 25, 23)', backgroundColor: 'transparent', opacity: '1' },
  };

  const elements: MockElement[] = items.map(item => {
    const tag = (item.tag ?? 'span').toLowerCase();
    return {
      nodeType: 1,
      localName: tag,
      tagName: tag.toUpperCase(),
      childNodes: [{ nodeType: 3, textContent: item.text ?? 'Sample text' }],
      parentElement: main,
      style: makeStyle(),
      closest: () => null,
      querySelectorAll: () => [],
      _computed: {
        color: item.color,
        backgroundColor: item.backgroundColor ?? 'transparent',
        opacity: item.opacity ?? '1',
      },
    };
  });

  const view = {
    getComputedStyle(el: MockElement) {
      return {
        color: el.style.getPropertyValue('color') || el._computed.color,
        backgroundColor: el.style.getPropertyValue('background-color') || el._computed.backgroundColor,
        opacity: el.style.getPropertyValue('opacity') || el._computed.opacity,
      };
    },
  };

  const doc = {
    body,
    defaultView: view,
    querySelector(selector: string) {
      return selector === 'main.ht-card' ? main : null;
    },
  } as unknown as Document;

  return { doc, elements };
}

describe('normalizeLowContrastText', () => {
  const LIGHT_BG = 'rgb(250, 248, 243)';
  const DARK_BGS = ['rgb(37, 38, 35)', '#2D2E2A'];
  const CHROMATIC_CASES = [
    { name: 'AnKing red', hex: '#ff0000' },
    { name: 'Eqaa green', hex: '#128554' },
    { name: 'Eqaa orange', hex: '#D47A14' },
    { name: 'Eqaa red', hex: '#C62828' },
    { name: 'Eqaa blue', hex: '#2557D6' },
  ];

  it('preserves chromatic medical highlights verbatim in Light mode (rgb(250, 248, 243))', () => {
    const { doc, elements } = makeMockDoc(
      CHROMATIC_CASES.map(c => ({ color: c.hex, text: c.name })),
      LIGHT_BG,
    );

    normalizeLowContrastText(doc, false, LIGHT_BG);

    CHROMATIC_CASES.forEach((c, idx) => {
      const overridden = elements[idx].style.getPropertyValue('color');
      assert.equal(
        overridden,
        '',
        `${c.name} (${c.hex}) must not be overwritten in Light mode, got "${overridden}"`,
      );
    });
  });

  for (const darkBg of DARK_BGS) {
    it(`keeps chromatic medical highlights chromatic and legible in Dark mode (${darkBg})`, () => {
      const { doc, elements } = makeMockDoc(
        CHROMATIC_CASES.map(c => ({ color: c.hex, text: c.name })),
        darkBg,
      );

      normalizeLowContrastText(doc, true, darkBg);

      CHROMATIC_CASES.forEach((c, idx) => {
        const overridden = elements[idx].style.getPropertyValue('color');
        const effective = overridden || c.hex;

        assert.notEqual(
          overridden.toLowerCase(),
          '#f4f2eb',
          `${c.name} (${c.hex}) on ${darkBg} must never be overwritten to monochrome #f4f2eb`,
        );

        const ratio = contrastRatio(c.hex, darkBg);
        if (ratio >= 3.2) {
          assert.equal(
            overridden,
            '',
            `${c.name} (${c.hex}, ratio ${ratio.toFixed(2)}:1) on ${darkBg} should be preserved verbatim, got "${overridden}"`,
          );
        } else {
          assert.ok(
            overridden !== '',
            `${c.name} (${c.hex}, ratio ${ratio.toFixed(2)}:1) on ${darkBg} should be lightened for legibility`,
          );
          const newRatio = contrastRatio(effective, darkBg);
          const newChroma = rgbChroma(effective);
          assert.ok(
            newRatio >= 4.5,
            `${c.name} (${c.hex}) adjusted to ${effective} must have contrast >= 4.5:1 on ${darkBg}, got ${newRatio.toFixed(2)}:1`,
          );
          assert.ok(
            newChroma >= 28,
            `${c.name} (${c.hex}) adjusted to ${effective} must stay chromatic (chroma >= 28), got ${newChroma}`,
          );
        }
      });
    });
  }

  it('darkens genuinely unreadable chromatic text in Light mode while staying chromatic', () => {
    const { doc, elements } = makeMockDoc(
      [{ color: '#ffff00', text: 'Neon yellow' }],
      LIGHT_BG,
    );

    normalizeLowContrastText(doc, false, LIGHT_BG);

    const overridden = elements[0].style.getPropertyValue('color');
    assert.ok(overridden !== '', 'Unreadable neon yellow should be adjusted in Light mode');
    assert.notEqual(overridden.toLowerCase(), '#1c1917', 'Must not turn yellow into monochrome #1C1917');
    assert.ok(contrastRatio(overridden, LIGHT_BG) >= 4.5, `Adjusted yellow ${overridden} must reach >= 4.5:1`);
    assert.ok(rgbChroma(overridden) >= 28, `Adjusted yellow ${overridden} must remain chromatic`);
  });

  it('still normalizes achromatic washed-out grays and dimmed opacity to high-contrast ink', () => {
    const suites = [
      {
        dark: false,
        bg: LIGHT_BG,
        expectedInk: '#1c1917',
        grayCases: ['#ccc', '#bbb', '#aaa', '#999', 'rgba(28, 25, 23, 0.25)'],
      },
      {
        dark: true,
        bg: '#2D2E2A',
        expectedInk: '#f4f2eb',
        grayCases: ['#444', '#555', '#666', '#3a3b37', 'rgba(28, 25, 23, 0.25)'],
      },
    ] as const;

    for (const { dark, bg, expectedInk, grayCases } of suites) {
      const { doc, elements } = makeMockDoc(
        [
          ...grayCases.map(c => ({ color: c, text: `Gray ${c}` })),
          { color: '#1C1917', opacity: '0.25', text: 'Faded opacity text' },
        ],
        bg,
      );

      normalizeLowContrastText(doc, dark, bg);

      grayCases.forEach((c, idx) => {
        const overridden = elements[idx].style.getPropertyValue('color');
        assert.equal(
          overridden.toLowerCase(),
          expectedInk,
          `Achromatic gray ${c} in ${dark ? 'Dark' : 'Light'} mode must normalize to ${expectedInk}, got "${overridden}"`,
        );
        assert.ok(contrastRatio(overridden, bg) >= 4.5);
      });

      const faded = elements[grayCases.length];
      assert.equal(faded.style.getPropertyValue('opacity'), '1', 'Faded opacity must be restored to 1');
      if (dark) {
        assert.equal(faded.style.getPropertyValue('color').toLowerCase(), '#f4f2eb');
      }
    }
  });
});
