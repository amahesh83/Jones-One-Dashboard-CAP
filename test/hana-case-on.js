// Loaded with --import by `npm run test:hana-case`. A `NAME=1 command` prefix is sh syntax that cmd cannot run; setting the
// variable here works from every shell, and the test processes inherit it.
process.env.JOD_TEST_HANA_CASE = '1';
