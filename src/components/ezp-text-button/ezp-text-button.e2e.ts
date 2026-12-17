import { newE2EPage, E2EPage } from '@stencil/core/testing'
import { setHoverMedia } from '../../testing/mock-backend'

/**
 * End-to-end (real headless browser): the labelled button, as a real button
 * and as a link, with a real mouse and keyboard.
 */

/** `ezp-printing` normally provides these. */
const TOKENS = [
  '--ezp-theme-solid: rgb(0, 143, 178)',
  '--ezp-white-100: rgb(255, 255, 255)',
  '--ezp-core-shade-primary: rgb(240, 240, 240)',
  '--ezp-core-foreground-tertiary: rgb(150, 150, 150)',
  '--ezp-spacing-3: 8px',
].join('; ')

/** One button between two plain ones, with every click on it counted. */
async function openButton(attributes: string): Promise<E2EPage> {
  const page = await newE2EPage()
  await page.setContent(
    `<div style="${TOKENS}">
       <button id="before">Before</button>
       <ezp-text-button ${attributes}></ezp-text-button>
       <button id="after">After</button>
     </div>`,
  )
  await page.evaluate(() => {
    ;(window as any).clicks = 0
    document
      .querySelector('ezp-text-button')!
      .addEventListener('click', () => (window as any).clicks++)
  })
  return page
}

const clicks = (page: E2EPage): Promise<number> => page.evaluate(() => (window as any).clicks)

const control = (page: E2EPage) =>
  page.$eval('ezp-text-button >>> #button', (el) => ({
    tag: el.tagName.toLowerCase(),
    type: el.getAttribute('type'),
    href: el.getAttribute('href'),
    target: el.getAttribute('target'),
    label: el.getAttribute('aria-label'),
    disabled: (el as HTMLButtonElement).disabled === true,
  }))

/** Where focus is: the page-level element, and what holds it inside that. */
const focused = (page: E2EPage) =>
  page.evaluate(() => {
    const el = document.activeElement
    const inner = el?.shadowRoot?.activeElement
    return [el?.id || el?.tagName.toLowerCase(), inner?.id].filter(Boolean).join(' > ')
  })

const colours = (page: E2EPage) =>
  page.$eval('ezp-text-button >>> #button', (el) => {
    const style = getComputedStyle(el)
    return { background: style.backgroundColor, color: style.color, cursor: style.cursor }
  })

describe('ezp-text-button (e2e)', () => {
  describe('as a button', () => {
    it('renders a real button that carries its label as text and as its accessible name', async () => {
      const page = await openButton('type="button" label="Continue"')

      expect(await control(page)).toMatchObject({
        tag: 'button',
        type: 'button',
        label: 'Continue',
        disabled: false,
      })
      expect(await page.$eval('ezp-text-button >>> #label', (el: any) => el.text)).toBe('Continue')
    })

    it('passes a click on to the host page', async () => {
      const page = await openButton('type="button" label="Continue"')

      await (await page.find('ezp-text-button')).click()

      expect(await clicks(page)).toBe(1)
    })

    it('is reached with Tab and pressed with Enter and with Space', async () => {
      const page = await openButton('type="button" label="Continue"')
      await page.focus('#before')

      await page.keyboard.press('Tab')
      expect(await focused(page)).toBe('ezp-text-button > button')

      await page.keyboard.press('Enter')
      await page.keyboard.press('Space')
      expect(await clicks(page)).toBe(2)
    })

    it('shows a new label when it changes', async () => {
      const page = await openButton('type="button" label="Print"')

      await page.$eval('ezp-text-button', (el: any) => (el.label = 'Drucken'))
      await page.waitForChanges()

      expect((await control(page)).label).toBe('Drucken')
      expect(await page.$eval('ezp-text-button >>> #label', (el: any) => el.text)).toBe('Drucken')
    })

    it('small: sets the label in the smaller type', async () => {
      const page = await openButton('type="button" label="Continue" small')

      expect(await page.$eval('ezp-text-button >>> #label', (el: any) => el.level)).toBe('tertiary')
    })
  })

  describe('disabled', () => {
    it('ignores clicks', async () => {
      const page = await openButton('type="button" label="Continue" disabled')

      expect((await control(page)).disabled).toBe(true)
      await (await page.find('ezp-text-button')).click()

      expect(await clicks(page)).toBe(0)
    })

    it('is skipped by Tab', async () => {
      const page = await openButton('type="button" label="Continue" disabled')
      await page.focus('#before')

      await page.keyboard.press('Tab')

      expect(await focused(page)).toBe('after')
    })

    it('looks disabled, and no longer invites a click', async () => {
      const page = await openButton('type="button" label="Continue" disabled')

      expect(await colours(page)).toEqual({
        background: 'rgb(240, 240, 240)',
        color: 'rgb(150, 150, 150)',
        cursor: 'default',
      })
    })

    it('works again once it is enabled', async () => {
      const page = await openButton('type="button" label="Continue" disabled')

      await page.$eval('ezp-text-button', (el: any) => (el.disabled = false))
      await page.waitForChanges()
      await (await page.find('ezp-text-button')).click()

      expect(await clicks(page)).toBe(1)
    })
  })

  describe('levels', () => {
    it('primary, the default, is filled with the theme colour', async () => {
      const page = await openButton('type="button" label="Continue"')

      expect(await page.$eval('ezp-text-button', (el) => el.classList.contains('primary'))).toBe(
        true,
      )
      expect(await colours(page)).toMatchObject({
        background: 'rgb(0, 143, 178)',
        color: 'rgb(255, 255, 255)',
        cursor: 'pointer',
      })
    })

    it('secondary is a shaded button with themed text', async () => {
      const page = await openButton('type="button" label="Cancel" level="secondary"')

      expect(await colours(page)).toMatchObject({
        background: 'rgb(240, 240, 240)',
        color: 'rgb(0, 143, 178)',
      })
    })

    it('tertiary has no background until it is hovered', async () => {
      const page = await openButton('type="button" label="More" level="tertiary"')
      await setHoverMedia(page, 'ezp-text-button', true)

      expect(await colours(page)).toMatchObject({
        background: 'rgba(0, 0, 0, 0)',
        color: 'rgb(0, 143, 178)',
      })

      await (await page.find('ezp-text-button')).hover()

      expect((await colours(page)).background).toBe('rgb(240, 240, 240)')
    })

    it('tertiary stays without a background on a device that cannot hover', async () => {
      const page = await openButton('type="button" label="More" level="tertiary"')
      await setHoverMedia(page, 'ezp-text-button', false)

      // A tap leaves `:hover` set on a touch screen; the shade must not stick.
      await (await page.find('ezp-text-button')).hover()

      expect((await colours(page)).background).toBe('rgba(0, 0, 0, 0)')
    })
  })

  describe('as a link (no type)', () => {
    it('renders a link to its href that opens in the same tab', async () => {
      const page = await openButton('label="Help" href="https://example.test/help"')

      expect(await control(page)).toMatchObject({
        tag: 'a',
        href: 'https://example.test/help',
        target: '_self',
        label: 'Help',
      })
    })

    it('blank: opens in a new tab', async () => {
      const page = await openButton('label="Help" href="https://example.test/help" blank')

      expect((await control(page)).target).toBe('_blank')
    })

    it('is reached with Tab like any other link', async () => {
      const page = await openButton('label="Help" href="https://example.test/help"')
      await page.focus('#before')

      await page.keyboard.press('Tab')

      expect(await focused(page)).toBe('ezp-text-button > button')
    })
  })
})
