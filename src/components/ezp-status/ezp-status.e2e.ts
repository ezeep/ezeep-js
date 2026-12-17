import { newE2EPage, E2EPage } from '@stencil/core/testing'

/**
 * End-to-end test: renders the component in a real (headless) browser via the
 * full Stencil build. Requires `puppeteer` to be installed and a Chromium
 * binary available. Run with `npm run test.e2e`.
 */
describe('ezp-status (e2e)', () => {
  it('renders the description into the shadow DOM', async () => {
    const page = await newE2EPage()
    await page.setContent('<ezp-status description="Printing…"></ezp-status>')

    const host = await page.find('ezp-status')
    expect(host).not.toBeNull()

    const description = await page.find('ezp-status >>> #description')
    expect(description).not.toBeNull()
  })

  it('gives the primary action a visible background', async () => {
    const page = await newE2EPage()
    await page.setContent(
      // `ezp-printing` normally provides the theme colour.
      '<ezp-status style="--ezp-theme-solid: rgb(0 143 178)" instance="no-printers" close="Close"></ezp-status>',
    )

    // The label is white, so a transparent button is invisible (this happened on
    // Safari < 16.2, where the `color-mix()` gradient is invalid). Whatever the
    // browser supports, the button must paint either a gradient or a solid colour.
    const button = await page.find('ezp-status >>> ezp-text-button >>> #button')
    const style = await button.getComputedStyle()
    const painted = style.backgroundImage !== 'none' || style.backgroundColor !== 'rgba(0, 0, 0, 0)'

    expect(painted).toBe(true)
  })

  it('emits statusClose with the instance name when the close button is clicked', async () => {
    const page = await newE2EPage()
    await page.setContent('<ezp-status instance="print-success" close="Close"></ezp-status>')

    const closed = await page.spyOnEvent('statusClose')
    const closeButton = await page.find('ezp-status >>> ezp-text-button')
    await closeButton.click()
    await page.waitForChanges()

    expect(closed).toHaveReceivedEventDetail('print-success')
  })

  it('announces itself politely to assistive technology', async () => {
    const page = await newE2EPage()
    await page.setContent('<ezp-status description="Printing…"></ezp-status>')

    const host = await page.$eval('ezp-status', (el) => ({
      role: el.getAttribute('role'),
      live: el.getAttribute('aria-live'),
    }))
    expect(host).toEqual({ role: 'status', live: 'polite' })
  })

  describe('what it shows', () => {
    const parts = (page: E2EPage) =>
      page.$eval('ezp-status', (el: any) => {
        const root = el.shadowRoot!
        return {
          spinner: root.querySelector('#indicator') !== null,
          icon: root.querySelector('#icon ezp-icon')?.name ?? null,
          description: root.querySelector('#description').text,
          subtext: root.querySelector('#subtext')?.text ?? null,
          actions: Array.from(root.querySelectorAll('#footer ezp-text-button')).map(
            (button: any) => `${button.label} (${button.level})`,
          ),
        }
      })

    it('only the description when given nothing else', async () => {
      const page = await newE2EPage()
      await page.setContent('<ezp-status description="Done"></ezp-status>')

      expect(await parts(page)).toEqual({
        spinner: false,
        icon: null,
        description: 'Done',
        subtext: null,
        actions: [],
      })
      expect(await page.find('ezp-status >>> #footer')).toBeNull()
    })

    it('a spinner while processing, in place of any icon', async () => {
      const page = await newE2EPage()
      await page.setContent(
        '<ezp-status processing icon="checkmark-alt" description="Printing…"></ezp-status>',
      )

      expect(await parts(page)).toMatchObject({ spinner: true, icon: null })
      // Decoration: the description is what gets announced.
      expect(
        await page.$eval('ezp-status >>> #indicator', (el) => el.getAttribute('aria-hidden')),
      ).toBe('true')
    })

    it('its icon, a line of subtext, and the actions in the order cancel, close, retry', async () => {
      const page = await newE2EPage()
      await page.setContent(
        `<ezp-status icon="exclamation-mark" description="Failed" subtext="Try again later"
           cancel="Cancel" close="Close" retry="Retry"></ezp-status>`,
      )

      expect(await parts(page)).toEqual({
        spinner: false,
        icon: 'exclamation-mark',
        description: 'Failed',
        subtext: 'Try again later',
        // Retry is the way forward, so Close steps back next to it.
        actions: ['Cancel (secondary)', 'Close (secondary)', 'Retry (primary)'],
      })
    })

    it('makes Close the primary action when there is nothing to retry', async () => {
      const page = await newE2EPage()
      await page.setContent('<ezp-status description="Done" close="Close"></ezp-status>')

      expect((await parts(page)).actions).toEqual(['Close (primary)'])
    })

    it('follows a status that changes under it: spinner to result, with the right glyph', async () => {
      const page = await newE2EPage()
      await page.setContent('<ezp-status processing description="Printing…"></ezp-status>')
      const glyph = () =>
        page.$eval(
          'ezp-status >>> ezp-icon',
          (el) => el.shadowRoot!.querySelector('svg path')?.getAttribute('d') ?? null,
        )

      await page.$eval('ezp-status', (el: any) => {
        el.processing = false
        el.icon = 'exclamation-mark'
        el.description = 'Failed'
        el.retry = 'Retry'
      })
      await page.waitForChanges()
      expect(await parts(page)).toMatchObject({
        spinner: false,
        icon: 'exclamation-mark',
        description: 'Failed',
        actions: ['Retry (primary)'],
      })
      await page.waitForFunction(
        () =>
          document
            .querySelector('ezp-status')!
            .shadowRoot!.querySelector('ezp-icon')!
            .shadowRoot!.querySelector('svg path') !== null,
        { timeout: 5000 },
      )
      const failed = (await glyph())!

      // Straight from one result to another: the same icon element is kept.
      await page.$eval('ezp-status', (el: any) => {
        el.icon = 'checkmark-alt'
        el.description = 'Printed'
        el.retry = undefined
      })
      await page.waitForChanges()

      expect(await parts(page)).toMatchObject({ icon: 'checkmark-alt', actions: [] })
      await page.waitForFunction(
        (old: string) =>
          document
            .querySelector('ezp-status')!
            .shadowRoot!.querySelector('ezp-icon')!
            .shadowRoot!.querySelector('svg path')
            ?.getAttribute('d') !== old,
        { timeout: 5000 },
        failed,
      )
      expect(await glyph()).not.toBeNull()
    })
  })

  describe('actions', () => {
    const ALL =
      '<button id="outside">Outside</button><ezp-status instance="print-failed" description="Failed" cancel="Cancel" close="Close" retry="Retry"></ezp-status>'

    it('each action emits its own event, and only that, with the instance name', async () => {
      const page = await newE2EPage()
      await page.setContent(ALL)
      const cancelled = await page.spyOnEvent('statusCancel')
      const closed = await page.spyOnEvent('statusClose')
      const retried = await page.spyOnEvent('statusRetry')
      const buttons = await page.findAll('ezp-status >>> ezp-text-button')

      await buttons[0].click()
      expect(cancelled).toHaveReceivedEventDetail('print-failed')
      expect(closed).toHaveReceivedEventTimes(0)
      expect(retried).toHaveReceivedEventTimes(0)

      await buttons[2].click()
      expect(retried).toHaveReceivedEventDetail('print-failed')
      expect(cancelled).toHaveReceivedEventTimes(1)
      expect(closed).toHaveReceivedEventTimes(0)

      await buttons[1].click()
      expect(closed).toHaveReceivedEventDetail('print-failed')
      expect(cancelled).toHaveReceivedEventTimes(1)
      expect(retried).toHaveReceivedEventTimes(1)
    })

    it('are reached with Tab, in order, and pressed with Enter', async () => {
      const page = await newE2EPage()
      await page.setContent(ALL)
      const retried = await page.spyOnEvent('statusRetry')
      const focusedLabel = () =>
        page.evaluate(
          () => (document.activeElement?.shadowRoot?.activeElement as any)?.label ?? null,
        )
      await page.focus('#outside')

      const stops: string[] = []
      for (let i = 0; i < 3; i++) {
        await page.keyboard.press('Tab')
        stops.push(await focusedLabel())
      }
      expect(stops).toEqual(['Cancel', 'Close', 'Retry'])

      await page.keyboard.press('Enter')
      await page.waitForChanges()
      expect(retried).toHaveReceivedEventTimes(1)
    })

    it('reach listeners on the page (the events leave the shadow DOM)', async () => {
      const page = await newE2EPage()
      await page.setContent(`<div id="host-app">${ALL}</div>`)
      await page.evaluate(() => {
        ;(window as any).heard = []
        document.addEventListener('statusRetry', (event) =>
          (window as any).heard.push((event as CustomEvent).detail),
        )
      })

      await (await page.findAll('ezp-status >>> ezp-text-button'))[2].click()

      expect(await page.evaluate(() => (window as any).heard)).toEqual(['print-failed'])
    })
  })
})
