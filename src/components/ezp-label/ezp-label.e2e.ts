import { newE2EPage, E2EPage } from '@stencil/core/testing'

/**
 * End-to-end (real headless browser): the text label at a real width — type
 * scale, wrapping, clipping, and `isTruncated()`, which measures layout.
 */

async function openLabel(attributes: string, width?: number): Promise<E2EPage> {
  const page = await newE2EPage()
  await page.setContent(
    `<div id="frame" style="font-family: monospace; ${width ? `width: ${width}px` : ''}">
       <ezp-label ${attributes}></ezp-label>
     </div>`,
  )
  return page
}

const textStyle = (page: E2EPage, selector = 'ezp-label') =>
  page.$eval(selector, (el) => {
    const style = getComputedStyle(el.shadowRoot!.querySelector('#text')!)
    return { size: style.fontSize, line: style.lineHeight, weight: style.fontWeight }
  })

const textHeight = (page: E2EPage) =>
  page.$eval(
    'ezp-label',
    (el) => el.shadowRoot!.querySelector('#text')!.getBoundingClientRect().height,
  )

const isTruncated = (page: E2EPage) => page.$eval('ezp-label', (el: any) => el.isTruncated())

const LONG = 'A label that is much too long for the narrow space it was given'

describe('ezp-label (e2e)', () => {
  it('renders its text, and the new text when it changes', async () => {
    const page = await openLabel('text="Copies"')
    const shown = () =>
      page.$eval('ezp-label', (el) => el.shadowRoot!.querySelector('#text')!.textContent)

    expect(await shown()).toBe('Copies')

    await page.$eval('ezp-label', (el: any) => (el.text = 'Kopien'))
    await page.waitForChanges()

    expect(await shown()).toBe('Kopien')
  })

  it('sets the type scale by level', async () => {
    const page = await newE2EPage()
    await page.setContent(
      `<ezp-label id="default" text="x"></ezp-label>
       <ezp-label id="primary" level="primary" text="x"></ezp-label>
       <ezp-label id="secondary" level="secondary" text="x"></ezp-label>
       <ezp-label id="tertiary" level="tertiary" text="x"></ezp-label>`,
    )

    expect(await textStyle(page, '#primary')).toMatchObject({ size: '17px', line: '24px' })
    expect(await textStyle(page, '#secondary')).toMatchObject({ size: '14px', line: '20px' })
    expect(await textStyle(page, '#tertiary')).toMatchObject({ size: '12px', line: '18px' })
    // Secondary is the default.
    expect(await textStyle(page, '#default')).toEqual(await textStyle(page, '#secondary'))
  })

  it('sets the font weight', async () => {
    const page = await newE2EPage()
    await page.setContent(
      `<ezp-label id="default" text="x"></ezp-label>
       <ezp-label id="strong" weight="strong" text="x"></ezp-label>
       <ezp-label id="heavy" weight="heavy" text="x"></ezp-label>`,
    )

    expect((await textStyle(page, '#default')).weight).toBe('400')
    expect((await textStyle(page, '#strong')).weight).toBe('500')
    expect((await textStyle(page, '#heavy')).weight).toBe('600')
  })

  it('wraps text that does not fit on one line', async () => {
    const page = await openLabel(`text="${LONG}"`, 120)

    // Several 20px lines.
    expect(await textHeight(page)).toBeGreaterThan(20)
  })

  it('no-wrap: keeps the text on one line', async () => {
    const page = await openLabel(`no-wrap text="${LONG}"`, 120)

    expect(await textHeight(page)).toBe(20)
  })

  describe('ellipsis', () => {
    it('clips text that outgrows its space, on one line, and says so', async () => {
      const page = await openLabel(`ellipsis text="${LONG}"`, 120)

      const text = await page.$eval('ezp-label', (el) => {
        const node = el.shadowRoot!.querySelector('#text')!
        const style = getComputedStyle(node)
        return {
          width: node.getBoundingClientRect().width,
          height: node.getBoundingClientRect().height,
          overflow: style.overflow,
          textOverflow: style.textOverflow,
        }
      })
      expect(text).toEqual({ width: 120, height: 20, overflow: 'hidden', textOverflow: 'ellipsis' })
      expect(await isTruncated(page)).toBe(true)
    })

    it('reports text that fits as not truncated', async () => {
      const page = await openLabel('ellipsis text="Short"', 400)

      expect(await isTruncated(page)).toBe(false)
    })

    it('follows the space it is given: no longer truncated once there is room', async () => {
      const page = await openLabel(`ellipsis text="${LONG}"`, 120)
      expect(await isTruncated(page)).toBe(true)

      await page.$eval('#frame', (el) => ((el as HTMLElement).style.width = '2000px'))

      expect(await isTruncated(page)).toBe(false)
    })

    it('follows the text: truncated once it has grown too long', async () => {
      const page = await openLabel('ellipsis text="Short"', 120)
      expect(await isTruncated(page)).toBe(false)

      await page.$eval('ezp-label', (el: any, text: string) => (el.text = text), LONG)
      await page.waitForChanges()

      expect(await isTruncated(page)).toBe(true)
    })
  })
})
