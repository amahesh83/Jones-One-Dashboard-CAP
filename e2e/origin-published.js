// The test server publishes no incomplete-origin check. A test that stands in for a published one has to say so
// in the list of measures too, because the screens ask that service only for a published check (AUD-57).
export async function sayOriginPublished(page) {
  await page.route(/\/odata\/v4\/information\/measures\(\)/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, value: body.value.map((row) => (
      row.measure === 'incomplete-origin' ? { ...row, live_version: 1 } : row)) } });
  });
}
