// The test server publishes no incomplete-origin check. A test that stands in for a published one has to say so
// in the list of measures too, because the screens ask that service only for a published check (AUD-57).
// A spec that uses this has to drop its routes when each test ends (stopRoutes): the list can still be on its
// way then, and the handler would fail the test that has already passed.
export async function sayOriginPublished(page) {
  await page.route(/\/odata\/v4\/information\/measures\(\)/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, value: body.value.map((row) => (
      row.measure === 'incomplete-origin' ? { ...row, live_version: 1 } : row)) } });
  });
}

export const stopRoutes = ({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' });
