import fs from 'fs'
import path from 'path'
import { newE2EPage, E2EPage } from '@stencil/core/testing'

/**
 * End-to-end (real headless browser): the icon loads its glyph over the
 * network from the component's assets, which only a real build and a real
 * `fetch` exercise.
 */

/** The path data of a glyph as it is on disk, to tell one glyph from another. */
const pathData = (name: string): string => {
  const svg = fs.readFileSync(path.join(__dirname, 'assets', `glyph-${name}.svg`), 'utf8')
  return /\sd="([^"]+)"/.exec(svg)![1]
}

/** The path data of the glyph on screen, or null when no glyph is shown. */
const shownPathData = (page: E2EPage, selector = 'ezp-icon'): Promise<string | null> =>
  page.$eval(
    selector,
    (el) => el.shadowRoot!.querySelector('#glyph svg path')?.getAttribute('d') ?? null,
  )

const waitForGlyph = (page: E2EPage, name: string) =>
  page.waitForFunction(
    (d: string) =>
      document
        .querySelector('ezp-icon')!
        .shadowRoot!.querySelector('#glyph svg path')
        ?.getAttribute('d') === d,
    { timeout: 5000 },
    pathData(name),
  )

async function openIcon(attributes: string, style = ''): Promise<E2EPage> {
  const page = await newE2EPage()
  await page.setContent(`<ezp-icon ${attributes} style="${style}"></ezp-icon>`)
  return page
}

describe('ezp-icon (e2e)', () => {
  it('shows the glyph it is named after', async () => {
    const page = await openIcon('name="printer"')

    expect(await shownPathData(page)).toBe(pathData('printer'))
  })

  it('is hidden from assistive technology', async () => {
    const page = await openIcon('name="printer"')

    expect(await page.$eval('ezp-icon', (el) => el.getAttribute('aria-hidden'))).toBe('true')
  })

  it('comes in three sizes', async () => {
    const page = await newE2EPage()
    await page.setContent(
      `<ezp-icon id="normal" name="printer"></ezp-icon>
       <ezp-icon id="large" name="printer" size="large"></ezp-icon>
       <ezp-icon id="huge" name="printer" size="huge"></ezp-icon>`,
    )

    const sizes = await page.$$eval('ezp-icon', (icons) =>
      icons.map((icon) => {
        const host = icon.getBoundingClientRect()
        const svg = icon.shadowRoot!.querySelector('svg')!.getBoundingClientRect()
        return { id: icon.id, host: [host.width, host.height], glyph: [svg.width, svg.height] }
      }),
    )

    // The glyph is drawn on a canvas a third larger than the icon's own box.
    expect(sizes).toEqual([
      { id: 'normal', host: [18, 18], glyph: [24, 24] },
      { id: 'large', host: [36, 36], glyph: [48, 48] },
      { id: 'huge', host: [54, 54], glyph: [72, 72] },
    ])
  })

  it('is drawn in the text colour of its surroundings', async () => {
    const page = await openIcon('name="printer"', 'color: rgb(200, 30, 60)')

    const fill = await page.$eval(
      'ezp-icon',
      (el) => getComputedStyle(el.shadowRoot!.querySelector('svg')!).fill,
    )
    expect(fill).toBe('rgb(200, 30, 60)')
  })

  it('framed: sits on a round background with room around the glyph', async () => {
    const page = await openIcon(
      'name="printer" framed',
      '--ezp-spacing-3: 8px; --ezp-core-shade-primary: rgb(230, 230, 230)',
    )

    const frame = await page.$eval('ezp-icon', (el) => {
      const style = getComputedStyle(el)
      return {
        background: style.backgroundColor,
        radius: style.borderRadius,
        padding: style.paddingTop,
        width: el.getBoundingClientRect().width,
      }
    })
    expect(frame).toEqual({
      background: 'rgb(230, 230, 230)',
      radius: '50%',
      padding: '8px',
      width: 34,
    })
  })

  it('swaps the glyph when its name changes', async () => {
    const page = await openIcon('name="logo"')
    expect(await shownPathData(page)).toBe(pathData('logo'))

    await page.$eval('ezp-icon', (el: any) => (el.name = 'exclamation-mark'))

    await waitForGlyph(page, 'exclamation-mark')
  })

  it('ends on the last name when it changes again before the first glyph has arrived', async () => {
    const page = await openIcon('name="logo"')

    await page.$eval('ezp-icon', (el: any) => {
      el.name = 'printer'
      el.name = 'close'
    })

    await waitForGlyph(page, 'close')
    // …and a late answer for the name in between does not replace it.
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(await shownPathData(page)).toBe(pathData('close'))
  })

  it('shows nothing, rather than an error page, for a glyph that does not exist', async () => {
    const page = await openIcon('name="no-such-glyph"')

    const glyph = await page.$eval('ezp-icon', (el) => ({
      hydrated: el.classList.contains('hydrated'),
      content: el.shadowRoot!.querySelector('#glyph')!.innerHTML.trim(),
    }))
    expect(glyph).toEqual({ hydrated: true, content: '' })
  })

  it('drops the old glyph when renamed to one that does not exist', async () => {
    const page = await openIcon('name="logo"')

    await page.$eval('ezp-icon', (el: any) => (el.name = 'no-such-glyph'))

    await page.waitForFunction(
      () => document.querySelector('ezp-icon')!.shadowRoot!.querySelector('#glyph svg') === null,
      { timeout: 5000 },
    )
  })
})
