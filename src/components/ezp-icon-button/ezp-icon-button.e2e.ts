import { newE2EPage, E2EPage } from '@stencil/core/testing'
import { setHoverMedia } from '../../testing/mock-backend'

/**
 * End-to-end (real headless browser): the icon-only button, as a real button
 * and as a link, with a real mouse and keyboard.
 */

/** `ezp-printing` normally provides these. */
const TOKENS = [
  '--ezp-theme-solid: rgb(0, 143, 178)',
  '--ezp-white-100: rgb(255, 255, 255)',
  '--ezp-core-shade-primary: rgb(240, 240, 240)',
  '--ezp-core-foreground-tertiary: rgb(150, 150, 150)',
  '--ezp-spacing-2: 6px',
].join('; ')

/** One button between two plain ones, with every click on it counted. */
async function openButton(attributes: string): Promise<E2EPage> {
  const page = await newE2EPage()
  await page.setContent(
    `<div style="${TOKENS}; display: flex">
       <button id="before">Before</button>
       <ezp-icon-button ${attributes}></ezp-icon-button>
       <button id="after">After</button>
     </div>`,
  )
  await page.evaluate(() => {
    ;(window as any).clicks = 0
    document
      .querySelector('ezp-icon-button')!
      .addEventListener('click', () => (window as any).clicks++)
  })
  return page
}

const clicks = (page: E2EPage): Promise<number> => page.evaluate(() => (window as any).clicks)

const control = (page: E2EPage) =>
  page.$eval('ezp-icon-button >>> #button', (el) => ({
    tag: el.tagName.toLowerCase(),
    type: el.getAttribute('type'),
    href: el.getAttribute('href'),
    target: el.getAttribute('target'),
    label: el.getAttribute('aria-label'),
    disabled: (el as HTMLButtonElement).disabled === true,
  }))

const focused = (page: E2EPage) =>
  page.evaluate(() => {
    const el = document.activeElement
    const inner = el?.shadowRoot?.activeElement
    return [el?.id || el?.tagName.toLowerCase(), inner?.id].filter(Boolean).join(' > ')
  })

const colours = (page: E2EPage) =>
  page.$eval('ezp-icon-button >>> #button', (el) => {
    const style = getComputedStyle(el)
    return { background: style.backgroundColor, color: style.color, cursor: style.cursor }
  })

/** Click the very middle of the button, which is where the glyph is drawn. */
async function clickGlyph(page: E2EPage): Promise<void> {
  const glyph = (await page.$('ezp-icon-button >>> ezp-icon'))!
  const box = (await glyph.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

describe('ezp-icon-button (e2e)', () => {
  describe('as a button', () => {
    it('renders a real button showing its icon, named after it for assistive technology', async () => {
      const page = await openButton('type="button" icon="paper_range"')

      expect(await control(page)).toMatchObject({
        tag: 'button',
        type: 'button',
        label: 'paper range',
        disabled: false,
      })
      expect(await page.$eval('ezp-icon-button >>> ezp-icon', (el: any) => el.name)).toBe(
        'paper_range',
      )
      expect(await page.$('ezp-icon-button >>> ezp-icon >>> svg')).not.toBeNull()
    })

    it('passes a click on its glyph on to the host page', async () => {
      const page = await openButton('type="button" icon="close"')

      await clickGlyph(page)

      expect(await clicks(page)).toBe(1)
    })

    it('is reached with Tab and pressed with Enter and with Space', async () => {
      const page = await openButton('type="button" icon="close"')
      await page.focus('#before')

      await page.keyboard.press('Tab')
      expect(await focused(page)).toBe('ezp-icon-button > button')

      await page.keyboard.press('Enter')
      await page.keyboard.press('Space')
      expect(await clicks(page)).toBe(2)
    })

    it('shows the new icon, under its new name, when the icon changes', async () => {
      const page = await openButton('type="button" icon="menu"')
      const glyph = () =>
        page.$eval('ezp-icon-button >>> ezp-icon', (el) => el.shadowRoot!.innerHTML)
      const before = await glyph()

      await page.$eval('ezp-icon-button', (el: any) => (el.icon = 'close'))
      await page.waitForChanges()

      expect((await control(page)).label).toBe('close')
      await page.waitForFunction(
        (old: string) =>
          document.querySelector('ezp-icon-button')!.shadowRoot!.querySelector('ezp-icon')!
            .shadowRoot!.innerHTML !== old,
        { timeout: 5000 },
        before,
      )
    })
  })

  describe('disabled', () => {
    it('ignores clicks, on the glyph too', async () => {
      const page = await openButton('type="button" icon="close" disabled')

      expect((await control(page)).disabled).toBe(true)
      await clickGlyph(page)

      expect(await clicks(page)).toBe(0)
    })

    it('is skipped by Tab', async () => {
      const page = await openButton('type="button" icon="close" disabled')
      await page.focus('#before')

      await page.keyboard.press('Tab')

      expect(await focused(page)).toBe('after')
    })

    it('looks disabled, and no longer invites a click', async () => {
      const page = await openButton('type="button" icon="close" disabled')

      expect(await colours(page)).toEqual({
        background: 'rgb(240, 240, 240)',
        color: 'rgb(150, 150, 150)',
        cursor: 'default',
      })
    })
  })

  describe('levels', () => {
    it('primary, the default, is filled with the theme colour', async () => {
      const page = await openButton('type="button" icon="printer"')

      expect(await colours(page)).toMatchObject({
        background: 'rgb(0, 143, 178)',
        color: 'rgb(255, 255, 255)',
        cursor: 'pointer',
      })
    })

    it('tertiary has no background until it is hovered', async () => {
      const page = await openButton('type="button" icon="close" level="tertiary"')
      await setHoverMedia(page, 'ezp-icon-button', true)

      expect(await colours(page)).toMatchObject({
        background: 'rgba(0, 0, 0, 0)',
        color: 'rgb(0, 143, 178)',
      })

      await (await page.find('ezp-icon-button')).hover()

      expect((await colours(page)).background).toBe('rgb(240, 240, 240)')
    })

    it('tertiary stays without a background on a device that cannot hover', async () => {
      const page = await openButton('type="button" icon="close" level="tertiary"')
      await setHoverMedia(page, 'ezp-icon-button', false)

      // A tap leaves `:hover` set on a touch screen; the shade must not stick.
      await (await page.find('ezp-icon-button')).hover()

      expect((await colours(page)).background).toBe('rgba(0, 0, 0, 0)')
    })

    it('quaternary never gets a background, hovered or not', async () => {
      const page = await openButton('type="button" icon="close" level="quaternary"')
      await setHoverMedia(page, 'ezp-icon-button', true)

      await (await page.find('ezp-icon-button')).hover()

      expect(await colours(page)).toMatchObject({
        background: 'rgba(0, 0, 0, 0)',
        color: 'rgb(0, 143, 178)',
      })
    })

    it('draws its glyph in the button’s colour', async () => {
      const page = await openButton('type="button" icon="printer" level="secondary"')

      const fill = await page.$eval(
        'ezp-icon-button >>> ezp-icon',
        (el) => getComputedStyle(el.shadowRoot!.querySelector('svg')!).fill,
      )
      expect(fill).toBe('rgb(0, 143, 178)')
    })
  })

  describe('as a link (no type)', () => {
    it('renders a link to its href that opens in the same tab', async () => {
      const page = await openButton('icon="help" href="https://example.test/help"')

      expect(await control(page)).toMatchObject({
        tag: 'a',
        href: 'https://example.test/help',
        target: '_self',
        label: 'help',
      })
    })

    it('blank: opens in a new tab', async () => {
      const page = await openButton('icon="help" href="https://example.test/help" blank')

      expect((await control(page)).target).toBe('_blank')
    })
  })
})
