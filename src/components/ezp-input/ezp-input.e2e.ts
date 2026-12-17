import { newE2EPage, E2EPage } from '@stencil/core/testing'

/**
 * End-to-end (real headless browser): the text/number field with real typing,
 * including the debounce that batches keystrokes into one change event.
 */

async function openInput(attributes: string): Promise<E2EPage> {
  const page = await newE2EPage()
  await page.setContent(`<ezp-input ${attributes}></ezp-input>`)
  return page
}

/** `ezp-input` reports a change 500 ms after the last keystroke. */
const debounce = () => new Promise((resolve) => setTimeout(resolve, 650))

describe('ezp-input (e2e)', () => {
  it('renders its label, placeholder and suffix', async () => {
    const page = await openInput('label="Width" event-type="width" type="number" suffix="mm"')

    expect(await page.$eval('ezp-input >>> #label', (el: any) => el.text)).toBe('Width')
    expect(await page.$eval('ezp-input >>> #suffix', (el: any) => el.text)).toBe('mm')
    const field = await page.$eval('ezp-input >>> #input', (el) => ({
      type: el.getAttribute('type'),
      label: el.getAttribute('aria-label'),
    }))
    expect(field).toEqual({ type: 'number', label: 'Width' })
  })

  it('reports typed text once, after the user pauses', async () => {
    const page = await openInput(
      'label="Page Ranges" event-type="paper_ranges" placeholder="1-2,4"',
    )
    const changed = await page.spyOnEvent('inputValueChanged')

    await (await page.find('ezp-input >>> #input')).type('1-3,5')
    // Nothing yet: the keystrokes are still being collected.
    expect(changed).toHaveReceivedEventTimes(0)

    await debounce()

    expect(changed).toHaveReceivedEventTimes(1)
    expect(changed).toHaveReceivedEventDetail({ type: 'paper_ranges', value: '1-3,5' })
  })

  it('reports 0 when a number field is emptied', async () => {
    const page = await openInput('label="Width" event-type="width" type="number"')
    const changed = await page.spyOnEvent('inputValueChanged')
    const field = await page.find('ezp-input >>> #input')

    await field.type('7')
    await field.press('Backspace')
    await debounce()

    expect(changed).toHaveReceivedEventDetail({ type: 'width', value: 0 })
  })

  it('focuses the field when its label area is clicked', async () => {
    const page = await openInput('label="Width" event-type="width"')

    await (await page.find('ezp-input >>> #label')).click()
    await page.waitForChanges()

    const active = await page.$eval('ezp-input', (el) => el.shadowRoot!.activeElement?.id)
    expect(active).toBe('input')
    expect(await page.$eval('ezp-input', (el) => el.classList.contains('focused'))).toBe(true)
  })

  it('drops the focus highlight when the field loses focus', async () => {
    const page = await newE2EPage()
    await page.setContent(
      '<ezp-input label="Width" event-type="width"></ezp-input><button id="other">Other</button>',
    )
    const highlighted = () => page.$eval('ezp-input', (el) => el.classList.contains('focused'))

    await page.keyboard.press('Tab')
    await page.waitForChanges()
    expect(await highlighted()).toBe(true)

    await page.keyboard.press('Tab')
    await page.waitForChanges()
    expect(await highlighted()).toBe(false)
  })

  it('shows the value it is given, and a new one set by the host later', async () => {
    const page = await openInput('label="Width" event-type="width" type="number" value="210"')
    const shown = () => page.$eval('ezp-input >>> #input', (el) => (el as HTMLInputElement).value)

    expect(await shown()).toBe('210')

    await page.$eval('ezp-input', (el: any) => (el.value = 297))
    await page.waitForChanges()

    expect(await shown()).toBe('297')
  })

  it('exposes what was typed as its value right away, before the change is reported', async () => {
    const page = await openInput('label="Width" event-type="width" type="number"')
    const changed = await page.spyOnEvent('inputValueChanged')

    await (await page.find('ezp-input >>> #input')).type('148')

    expect(await page.$eval('ezp-input', (el: any) => el.value)).toBe('148')
    expect(changed).toHaveReceivedEventTimes(0)
  })

  it('keeps collecting while the user goes on typing: one report, with the final text', async () => {
    const page = await openInput('label="Page Ranges" event-type="paper_ranges"')
    const changed = await page.spyOnEvent('inputValueChanged')
    const field = await page.find('ezp-input >>> #input')

    await field.type('1-3')
    // Less than the 500 ms pause that would end the collecting.
    await new Promise((resolve) => setTimeout(resolve, 300))
    await field.type(',7')
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(changed).toHaveReceivedEventTimes(0)

    await debounce()

    expect(changed).toHaveReceivedEventTimes(1)
    expect(changed).toHaveReceivedEventDetail({ type: 'paper_ranges', value: '1-3,7' })
  })

  it('reports an emptied text field as empty text', async () => {
    const page = await openInput('label="Page Ranges" event-type="paper_ranges" value="4"')
    const changed = await page.spyOnEvent('inputValueChanged')
    const field = await page.find('ezp-input >>> #input')

    await field.press('End')
    await field.press('Backspace')
    await debounce()

    expect(changed).toHaveReceivedEventDetail({ type: 'paper_ranges', value: '' })
  })

  it('reports the event type in lower case', async () => {
    const page = await openInput('label="Width" event-type="WIDTH"')
    const changed = await page.spyOnEvent('inputValueChanged')

    await (await page.find('ezp-input >>> #input')).type('5')
    await debounce()

    expect(changed).toHaveReceivedEventDetail({ type: 'width', value: '5' })
  })

  it('reports a change without failing when no event type was given', async () => {
    const page = await openInput('label="Note"')
    const errors: string[] = []
    page.on('pageerror', (error: Error) => errors.push(error.message))
    const changed = await page.spyOnEvent('inputValueChanged')

    await (await page.find('ezp-input >>> #input')).type('abc')
    await debounce()

    expect(errors).toEqual([])
    expect(changed).toHaveReceivedEventDetail({ type: '', value: 'abc' })
  })

  it('does not accept letters in a number field', async () => {
    const page = await openInput('label="Width" event-type="width" type="number"')
    const changed = await page.spyOnEvent('inputValueChanged')

    await (await page.find('ezp-input >>> #input')).type('2x1y0')
    await debounce()

    expect(changed).toHaveReceivedEventDetail({ type: 'width', value: '210' })
  })

  it('shows an icon in front of the label when given one', async () => {
    const page = await openInput('label="Width" event-type="width" icon="width"')

    expect(await page.$eval('ezp-input', (el) => el.classList.contains('has-icon'))).toBe(true)
    expect(await page.$eval('ezp-input >>> #icon', (el: any) => el.name)).toBe('width')
    const order = await page.$eval('ezp-input', (el) => {
      const left = (id: string) => el.shadowRoot!.querySelector(id)!.getBoundingClientRect().left
      return left('#icon') < left('#label') && left('#label') < left('#input')
    })
    expect(order).toBe(true)
  })

  it('has no icon, and leaves no room for one, by default', async () => {
    const page = await openInput('label="Width" event-type="width"')

    expect(await page.find('ezp-input >>> #icon')).toBeNull()
    expect(await page.$eval('ezp-input', (el) => el.classList.contains('has-icon'))).toBe(false)
  })
})
