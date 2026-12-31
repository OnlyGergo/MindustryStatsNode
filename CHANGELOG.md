# Changelog

## [10.0.1](https://github.com/OnlyGergo/MindustryStatsNode/compare/v9.33.0...v10.0.1) (2026-12-31)


### ⚠ BREAKING CHANGES

* deployment is by container image; build.sh and the collector.zip/build.zip artifacts are gone. Configuration comes from environment variables and no env file is needed.

### Features

* **ci:** add arm64 build for one build ([c7be697](https://github.com/OnlyGergo/MindustryStatsNode/commit/c7be697297ee24514a6477f8e0e587cc5f50eba8))
* **ci:** build on staging ([c245eff](https://github.com/OnlyGergo/MindustryStatsNode/commit/c245eff833394fc1d23aa7fe402706339fa6948b))
* release app and collector as container images ([d733ef5](https://github.com/OnlyGergo/MindustryStatsNode/commit/d733ef52bfc22d7d267ca07aa1ab2b3129f00235))


### Bug Fixes

* don't build for amd64 ([be7357f](https://github.com/OnlyGergo/MindustryStatsNode/commit/be7357f83c07e356fd79c2f97a250d8c5eba6e94))
* **frontend:** size tables and charts to their panel, not the window ([e1c9805](https://github.com/OnlyGergo/MindustryStatsNode/commit/e1c980521ad7b532ad2bbbc9afa1afbafbd2f4e1))
