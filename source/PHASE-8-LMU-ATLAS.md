# Атлас Le Mans Ultimate · Phase 8

На 19 декабря 2026 года в проверенном списке LMU 1.5 с DLC открываются **20 из 20 трасс и 41 из 41 конфигурации**. У них 36 разных двумерных контуров. Пробелов по выявленным выпущенным конфигурациям нет. Проверка касается формы маршрута. Точность координат игры, место старта, пит-лейн, высота и границы дорожного полотна не установлены.

## Как пользоваться

1. Откройте «Атлас трасс», выберите трассу и конфигурацию. Можно приблизить контур, перетащить его и нажать «Вписать». С клавиатуры работают плюс, минус, стрелки и Home. Ссылка GeoJSON сохраняет открытый контур.
2. В «Сессиях» откройте локальную запись LMU и выберите круги A и B. В «Обзоре» нажмите одну из строк «Где потеряно время». Сверьте время в карточке с графиком и перейдите на карту.
3. Раскройте «Справочная карта». При неопределённом совпадении укажите трассу и вариант вручную. «По данным записи» отменяет исправление. Выбор общий для телеметрии и атласа, сохраняется при смене A/B и очищается при замене записи. Он не влияет на дистанцию, дельту и камеру A/B.
4. При отсутствии координат остаются измерения на графиках и шкале дистанции. Справочная схема доступна независимо. На неё не переносятся ни траектории, ни тепловая карта, ни события.

## Откуда взят список

- [Официальный каталог LMU](https://lemansultimate.com/circuits/) содержит 18 страниц. Ссылки на отдельные страницы приведены в таблице. [Выпуск 1.5 от 8 декабря](https://store.steampowered.com/news/app/2399420/view/1851095567591387) добавил Indianapolis и Watkins Glen. Для них учтены [Road Course, Grand Prix и Short](https://lemansultimate.com/le-mans-ultimate-announces-final-us-track-dlc-together-with-new-racecontrol-gg/).
- Проверены [февральские](https://store.steampowered.com/news/app/2399420/view/1792116353352114) и [июньские](https://store.steampowered.com/news/app/2399420/view/1801617199551154) изменения 2025 года, [ELMS](https://lemansultimate.com/le-mans-ultimate-releases-v1-3-update-with-final-elms-content-performance-updates/), [примечания 1.3](https://store.steampowered.com/news/app/2399420/view/1828441623111790), [US Pack 1](https://lemansultimate.com/le-mans-ultimate-goes-stateside-with-us-track-dlc-and-v1-4-update/) и [US Pack 2](https://lemansultimate.com/le-mans-ultimate-adds-second-us-track-pack-dlc-alongside-elms-2026-season-liveries/).
- **Анонсы вне подсчёта.** Для Barcelona выпущен вариант 2025 без финальной шиканы. [Разработчик заявил о планах добавить другие варианты](https://store.steampowered.com/news/app/2399420/view/1827626365770594). Подтверждения их выпуска в проверенных обновлениях нет.
- Дополнительно сверены названия и формы с [открытым перечнем LMUSessionTracker](https://github.com/mbeader/LMUSessionTracker/tree/1f7bae139b17c8926339097e68c91fb5f0bf5e29/Server/Tracks). Showroom исключён. Для проверки вариантов одной трассы сравнивались формы замкнутых линий при равномерной выборке по длине с учётом сдвига старта и ориентации осей. Координаты из этого перечня в приложение не перенесены.

## Что было в проекте

Сверены исторические [Track Atlas](../atlas/app.js) и [манифест](../telemetry/data/atlas/manifest.json), [браузерный модуль](engine/apps/browser-telemetry/src/atlas.js), [его данные](engine/apps/browser-telemetry/data/atlas/manifest.json) и [мобильный справочник](engine/apps/mobile/data/circuits.js). В старом манифесте 18 трасс и 38 вариантов, из них 15 без файла геометрии. В новом интерфейсе до этой работы были доступны только [Sebring](app/assets/sebring.geojson) и [Algarve](app/assets/algarve-gp.geojson).

Сохранены 18 готовых контуров. Ещё 18 собраны из связанных участков OpenStreetMap. В частности, прежний вариант Barcelona содержал финальную шикану, а прежняя линия Paul Ricard соответствует 1A-V2. Для ELMS с Chicane Nord подготовлен отдельный контур. Варианты 1A и 1A-V2 различаются первой связкой. В Watkins Glen Short сохранена Inner Loop и пропущена Boot. Для COTA National выбрана петля около 3 725 м. В Le Mans Mulsanne прямая проходит без двух шикан.

По одному контуру используют Algarve WEC и ELMS, Imola WEC и ELMS, Spa WEC, Endurance и ELMS, Silverstone GP ELMS и WEC. В этих группах совпадает маршрут по основному полотну. Все варианты имеют собственные ID. Выбор короткой конфигурации всегда ведёт к отдельному файлу.

## Инвентаризация

В [каталоге](app/atlas/catalog.json) ID принадлежат APEX LAB. Столбец LMU содержит текстовые названия для сопоставления с TrackName и TrackLayout. Числовые идентификаторы игры не подтверждены. Дополнительные алиасы указаны через запятую. Совпадение только с названием трассы при нескольких вариантах требует уточнения. Длина в метрах вычислена по геометрии и не участвует в выборе.

Источники карт в таблице ведут на сами файлы. «Архив» обозначает [сохранённую базу Track Atlas](engine/apps/browser-telemetry/data/atlas/NOTICE.txt) с указанием исходных данных OSM и, для части США, снимков USDA/USGS в общественном достоянии. «OSM» обозначает новые линии с ID исходных путей и SHA-256 снимка в свойствах. Для базы координат действует [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), © OpenStreetMap contributors. [Атрибуция и условия](app/atlas/NOTICE.txt).

| Трасса и алиасы | Конфигурация | ID APEX | Название LMU | Алиасы конфигурации | Источник и длина, м | Лицензия | Статус |
|---|---|---|---|---|---|---|---|
| [Algarve International Circuit](https://lemansultimate.com/circuit/portimao/) · Portimão, Portimao, Autódromo Internacional do Algarve | WEC / Grand Prix | `algarve-gp` | Algarve International Circuit | GP, Grand Prix, Algarve International Circuit, WEC | [Архив · 4648](engine/apps/browser-telemetry/data/atlas/algarve-gp.geojson) | ODbL 1.0 | Открыта |
| [Algarve International Circuit](https://lemansultimate.com/circuit/portimao/) · Portimão, Portimao, Autódromo Internacional do Algarve | ELMS | `algarve-elms` | Algarve International Circuit - ELMS | ELMS | [Архив · 4648](engine/apps/browser-telemetry/data/atlas/algarve-gp.geojson) | ODbL 1.0 | Открыта |
| [Autodromo Internazionale Enzo e Dino Ferrari](https://lemansultimate.com/circuit/imola/) · Imola, Autodromo Enzo e Dino Ferrari | WEC | `imola-gp` | Autodromo Enzo e Dino Ferrari | WEC, GP, Autodromo Internazionale Enzo e Dino Ferrari | [Архив · 4905](engine/apps/browser-telemetry/data/atlas/imola.geojson) | ODbL 1.0 | Открыта |
| [Autodromo Internazionale Enzo e Dino Ferrari](https://lemansultimate.com/circuit/imola/) · Imola, Autodromo Enzo e Dino Ferrari | ELMS | `imola-elms` | Autodromo Enzo e Dino Ferrari - ELMS | ELMS | [Архив · 4905](engine/apps/browser-telemetry/data/atlas/imola.geojson) | ODbL 1.0 | Открыта |
| [Autodromo Jose Carlos Pace](https://lemansultimate.com/circuit/interlagos/) · Interlagos, Autódromo José Carlos Pace | Grand Prix | `interlagos-gp` | Autódromo José Carlos Pace | GP, WEC, Autodromo Jose Carlos Pace | [Архив · 4309](engine/apps/browser-telemetry/data/atlas/interlagos.geojson) | ODbL 1.0 | Открыта |
| [Autodromo Nazionale Monza](https://lemansultimate.com/circuit/monza/) · Monza | Grand Prix | `monza-gp` | Autodromo Nazionale Monza | GP, WEC, Autodromo Nazionale Monza | [Архив · 5794](engine/apps/browser-telemetry/data/atlas/monza.geojson) | ODbL 1.0 | Открыта |
| [Autodromo Nazionale Monza](https://lemansultimate.com/circuit/monza/) · Monza | Curva Grande | `monza-curva-grande` | Monza Curva Grande Circuit | Curva Grande, Monza Curva Grande Circuit | [OSM · 5751](app/atlas/monza-curva-grande.geojson) | ODbL 1.0 | Открыта |
| [Bahrain International Circuit](https://lemansultimate.com/circuit/bahrain/) · Bahrain, Sakhir | WEC / Grand Prix | `bahrain-gp` | Bahrain International Circuit | WEC, GP, Grand Prix, Bahrain International Circuit | [Архив · 5420](engine/apps/browser-telemetry/data/atlas/bahrain.geojson) | ODbL 1.0 | Открыта |
| [Bahrain International Circuit](https://lemansultimate.com/circuit/bahrain/) · Bahrain, Sakhir | Endurance | `bahrain-endurance` | Bahrain Endurance Circuit | Endurance, Bahrain Endurance | [OSM · 6315](app/atlas/bahrain-endurance.geojson) | ODbL 1.0 | Открыта |
| [Bahrain International Circuit](https://lemansultimate.com/circuit/bahrain/) · Bahrain, Sakhir | Outer | `bahrain-outer` | Bahrain Outer Circuit | Outer, Bahrain Outer Circuit | [Архив · 3551](engine/apps/browser-telemetry/data/atlas/bahrain-outer.geojson) | ODbL 1.0 | Открыта |
| [Bahrain International Circuit](https://lemansultimate.com/circuit/bahrain/) · Bahrain, Sakhir | Paddock | `bahrain-paddock` | Bahrain Paddock Circuit | Paddock, Bahrain Paddock | [OSM · 3836](app/atlas/bahrain-paddock.geojson) | ODbL 1.0 | Открыта |
| [Circuit Paul Ricard](https://lemansultimate.com/circuit/circuit-paul-ricard/) · Paul Ricard, Le Castellet | ELMS · Chicane Nord | `paul-ricard-elms` | Paul Ricard - ELMS | ELMS, Circuit Paul Ricard | [OSM · 5828](app/atlas/paul-ricard-elms.geojson) | ODbL 1.0 | Открыта |
| [Circuit Paul Ricard](https://lemansultimate.com/circuit/circuit-paul-ricard/) · Paul Ricard, Le Castellet | 1A | `paul-ricard-1a` | Paul Ricard - 1A | 1A | [OSM · 5729](app/atlas/paul-ricard-1a.geojson) | ODbL 1.0 | Открыта |
| [Circuit Paul Ricard](https://lemansultimate.com/circuit/circuit-paul-ricard/) · Paul Ricard, Le Castellet | 1A-V2 | `paul-ricard-1av2` | Paul Ricard - 1A-V2 | 1AV2, 1A-V2 | [Архив · 5771](engine/apps/browser-telemetry/data/atlas/paul-ricard.geojson) | ODbL 1.0 | Открыта |
| [Circuit Paul Ricard](https://lemansultimate.com/circuit/circuit-paul-ricard/) · Paul Ricard, Le Castellet | 1A-V2 Short | `paul-ricard-1av2-short` | Paul Ricard - 1A-V2-Short | 1AV2-Short, 1A-V2 Short | [OSM · 5205](app/atlas/paul-ricard-1av2-short.geojson) | ODbL 1.0 | Открыта |
| [Circuit Paul Ricard](https://lemansultimate.com/circuit/circuit-paul-ricard/) · Paul Ricard, Le Castellet | 3A | `paul-ricard-3a` | Paul Ricard - 3A | 3A | [OSM · 3767](app/atlas/paul-ricard-3a.geojson) | ODbL 1.0 | Открыта |
| [Circuit de Barcelona-Catalunya](https://lemansultimate.com/circuit/circuit-de-barcelona-catalunya/) · Barcelona, Circuit de Barcelona Catalunya, Circuit de Barcelona | ELMS · без финальной шиканы | `barcelona-gp` | Circuit de Barcelona | GP, ELMS, Circuit de Barcelona-Catalunya, No Chicane | [OSM · 4667](app/atlas/barcelona-gp.geojson) | ODbL 1.0 | Открыта |
| [Circuit de Spa-Francorchamps](https://lemansultimate.com/circuit/spa/) · Spa-Francorchamps, Spa | WEC | `spa-gp` | Circuit de Spa-Francorchamps | WEC, GP, Circuit de Spa-Francorchamps | [Архив · 6995](engine/apps/browser-telemetry/data/atlas/spa.geojson) | ODbL 1.0 | Открыта |
| [Circuit de Spa-Francorchamps](https://lemansultimate.com/circuit/spa/) · Spa-Francorchamps, Spa | Endurance | `spa-endurance` | Circuit de Spa-Francorchamps Endurance | Endurance, Spa Endurance | [Архив · 6995](engine/apps/browser-telemetry/data/atlas/spa.geojson) | ODbL 1.0 | Открыта |
| [Circuit de Spa-Francorchamps](https://lemansultimate.com/circuit/spa/) · Spa-Francorchamps, Spa | ELMS | `spa-elms` | Circuit de Spa-Francorchamps - ELMS | ELMS | [Архив · 6995](engine/apps/browser-telemetry/data/atlas/spa.geojson) | ODbL 1.0 | Открыта |
| [Circuit de la Sarthe](https://lemansultimate.com/circuit/circuit-de-la-sarthe/) · Le Mans, Circuit de La Sarthe, Le Mans 24h | 24 Hours | `le-mans-24h` | Circuit de la Sarthe | 24h, WEC, Circuit de la Sarthe, 24 Hours | [Архив · 13630](engine/apps/browser-telemetry/data/atlas/le-mans.geojson) | ODbL 1.0 | Открыта |
| [Circuit de la Sarthe](https://lemansultimate.com/circuit/circuit-de-la-sarthe/) · Le Mans, Circuit de La Sarthe, Le Mans 24h | Mulsanne / без шикан | `le-mans-mulsanne` | Circuit de la Sarthe Mulsanne | Mulsanne, Circuit de la Sarthe Mulsanne | [OSM · 13547](app/atlas/le-mans-mulsanne.geojson) | ODbL 1.0 | Открыта |
| [Circuit of the Americas](https://lemansultimate.com/circuit/cota/) · COTA | Grand Prix | `cota-gp` | Circuit of the Americas | GP, WEC, Circuit of the Americas | [Архив · 5500](engine/apps/browser-telemetry/data/atlas/cota.geojson) | ODbL 1.0 | Открыта |
| [Circuit of the Americas](https://lemansultimate.com/circuit/cota/) · COTA | National | `cota-national` | COTA National Circuit | National, COTA National | [OSM · 3725](app/atlas/cota-national.geojson) | ODbL 1.0 | Открыта |
| [Daytona International Speedway](https://lemansultimate.com/circuit/daytona-international-speedway/) · Daytona | Road Course | `daytona-road` | Daytona International Speedway Road Course | Road Course, Daytona International Speedway, RC | [Архив · 5746](engine/apps/browser-telemetry/data/atlas/daytona.geojson) | ODbL 1.0 | Открыта |
| [Fuji Speedway](https://lemansultimate.com/circuit/fuji/) · Fuji International Speedway, Fuji International Circuit, Fuji | WEC | `fuji-gp` | Fuji Speedway | WEC, GP, Fuji Speedway | [Архив · 4554](engine/apps/browser-telemetry/data/atlas/fuji.geojson) | ODbL 1.0 | Открыта |
| [Fuji Speedway](https://lemansultimate.com/circuit/fuji/) · Fuji International Speedway, Fuji International Circuit, Fuji | Classic / без шиканы | `fuji-classic` | Fuji Speedway Classic | Classic, Fuji Classic | [OSM · 4520](app/atlas/fuji-classic.geojson) | ODbL 1.0 | Открыта |
| [Indianapolis Motor Speedway](https://lemansultimate.com/le-mans-ultimate-announces-final-us-track-dlc-together-with-new-racecontrol-gg/) · Indianapolis, Indy, IMS | Road Course | `indianapolis-road` | Indianapolis Road Course | Road Course, Road, RC | [OSM · 3911](app/atlas/indianapolis-road.geojson) | ODbL 1.0 | Открыта |
| [Lusail International Circuit](https://lemansultimate.com/circuit/lusail-international/) · Losail International Circuit, Lusail, Qatar, Losail | Grand Prix | `lusail-gp` | Lusail International Circuit | GP, WEC, Lusail International Circuit | [Архив · 5426](engine/apps/browser-telemetry/data/atlas/lusail.geojson) | ODbL 1.0 | Открыта |
| [Lusail International Circuit](https://lemansultimate.com/circuit/lusail-international/) · Losail International Circuit, Lusail, Qatar, Losail | Short | `lusail-short` | Lusail Short Circuit | Short, Qatar Short | [OSM · 3692](app/atlas/lusail-short.geojson) | ODbL 1.0 | Открыта |
| [Michelin Raceway Road Atlanta](https://lemansultimate.com/circuit/michelin-raceway-road-atlanta/) · Road Atlanta | Full Course | `road-atlanta-full` | Michelin Raceway Road Atlanta | Full Course, Michelin Raceway Road Atlanta | [Архив · 4088](engine/apps/browser-telemetry/data/atlas/road-atlanta.geojson) | ODbL 1.0 | Открыта |
| [Sebring International Raceway](https://lemansultimate.com/circuit/sebring/) · Sebring | International / WEC | `sebring-wec` | Sebring International Raceway | WEC, Sebring International Raceway, International | [Архив · 5866](engine/apps/browser-telemetry/data/atlas/sebring.geojson) | ODbL 1.0 | Открыта |
| [Sebring International Raceway](https://lemansultimate.com/circuit/sebring/) · Sebring | School | `sebring-school` | Sebring School Circuit | School, Sebring School Circuit | [OSM · 3119](app/atlas/sebring-school.geojson) | ODbL 1.0 | Открыта |
| [Silverstone](https://lemansultimate.com/circuit/silverstone-international/) · Silverstone Circuit, Silverstone International, Silverstone Grand Prix Circuit | Grand Prix · ELMS | `silverstone-gp` | Silverstone Grand Prix Circuit - ELMS | GP, ELMS, Grand Prix, GP ELMS | [Архив · 5881](engine/apps/browser-telemetry/data/atlas/silverstone.geojson) | ODbL 1.0 | Открыта |
| [Silverstone](https://lemansultimate.com/circuit/silverstone-international/) · Silverstone Circuit, Silverstone International, Silverstone Grand Prix Circuit | Grand Prix · WEC (Wing) | `silverstone-wec` | Silverstone Grand Prix Circuit - WEC | WEC, GP WEC, Wing | [Архив · 5881](engine/apps/browser-telemetry/data/atlas/silverstone.geojson) | ODbL 1.0 | Открыта |
| [Silverstone](https://lemansultimate.com/circuit/silverstone-international/) · Silverstone Circuit, Silverstone International, Silverstone Grand Prix Circuit | National | `silverstone-national` | Silverstone National Circuit | National | [OSM · 2635](app/atlas/silverstone-national.geojson) | ODbL 1.0 | Открыта |
| [Silverstone](https://lemansultimate.com/circuit/silverstone-international/) · Silverstone Circuit, Silverstone International, Silverstone Grand Prix Circuit | International | `silverstone-international` | Silverstone International Circuit | International | [OSM · 2976](app/atlas/silverstone-international.geojson) | ODbL 1.0 | Открыта |
| [Streets of Long Beach](https://lemansultimate.com/circuit/streets-of-long-beach-circuit/) · Long Beach, Long Beach Street Circuit, Streets of Long Beach Circuit, Grand Prix of Long Beach | Street Circuit | `long-beach-street` | Grand Prix of Long Beach | Street Circuit, Streets of Long Beach | [Архив · 3220](engine/apps/browser-telemetry/data/atlas/long-beach.geojson) | ODbL 1.0 | Открыта |
| [Watkins Glen International](https://lemansultimate.com/le-mans-ultimate-announces-final-us-track-dlc-together-with-new-racecontrol-gg/) · Watkins Glen, The Glen | Grand Prix | `watkins-glen-gp` | Watkins Glen International | Grand Prix, GP, Full Course, Long Course, Watkins Glen GP | [OSM · 5473](app/atlas/watkins-glen-gp.geojson) | ODbL 1.0 | Открыта |
| [Watkins Glen International](https://lemansultimate.com/le-mans-ultimate-announces-final-us-track-dlc-together-with-new-racecontrol-gg/) · Watkins Glen, The Glen | Short | `watkins-glen-short` | Watkins Glen Short | Short Circuit, Short, Short Course | [OSM · 3935](app/atlas/watkins-glen-short.geojson) | ODbL 1.0 | Открыта |
| [WeatherTech Raceway Laguna Seca](https://lemansultimate.com/circuit/weathertech-raceway-laguna-seca/) · Laguna Seca | Full Course | `laguna-seca-full` | WeatherTech Raceway Laguna Seca | Full Course, WeatherTech Raceway Laguna Seca | [Архив · 3602](engine/apps/browser-telemetry/data/atlas/laguna-seca.geojson) | ODbL 1.0 | Открыта |

## Проверки сборки 0.21.0-phase8-atlas

Ветка разработки основана на [приёмке 7.1](PHASE-7-1-ACCEPTANCE.md), коммит `4d349ba`. Из каталога не выполняются запросы к OSM, Steam или GitHub. Снимки экрана сделаны на справочных картах и синтетике.

| Проверка | Результат |
|---|---|
| npm test | 322 прошли, 3 ожидаемых пропуска приватных проверок |
| Chromium | 13 проверок интерфейса, 13 импорта, 9 анализа, 25 карты и графиков |
| WebKit на Linux | 25 проверок карты и графиков |
| Атлас в Chromium и WebKit | 41 конфигурация × 2 ширины (1366 и 320 px) × 2 браузера, 164 открытия |
| Новые контуры | 4 814 из 4 814 отрезков связаны соседними узлами заявленных путей OSM |
| Сборка | Проверены / и /apex-lab/, SHA-256 всех подключённых карт, отсутствие личных баз и абсолютных локальных путей |
| Защищённый движок | check:security и check:provenance пройдены |

Тесты сверяют ID и названия, фиксированное соответствие ID контрольной сумме контура, допустимые совпадения форм, длину и замкнутость. Браузерный обход проверяет подписи, ссылки на файлы, попадание контура в кадр, размеры кнопок и отсутствие горизонтальной прокрутки. Пройдены смена A/B, ручное исправление, восстановление названия из записи, запоздалый ответ и повреждённая карта. При смене схемы сохраняются границы, курсор, камера и измеренное время в карточке и графиках.

После установки зависимостей и браузеров Playwright запустите проверки из каталога приложения.

```sh
npm test
npm run check:security
npm run check:provenance
npm run build
npm run check:build
npm run build -- --base=/apex-lab/
npm run check:build
npm run test:e2e
npm run test:import:e2e
npm run test:analysis:e2e
npm run test:trajectory:e2e
npm run test:atlas:e2e
APEX_BROWSER=webkit npm run test:trajectory:e2e
APEX_BROWSER=webkit npm run test:atlas:e2e
```

Дополнительная проверка `python3 scripts/check-atlas-osm.py tmp` использует исходные локальные снимки *.osm, сверяет их SHA-256 и проверяет каждую пару соседних координат. Снимки в Git и приложение не входят. Повторная выгрузка из обновляемой базы OSM может иметь другую контрольную сумму.

Остаётся проверка на физическом iPhone и Windows с импортом, сменой A/B, выбором потери, картой, графиками и неполной записью. В облаке нет приватных записей и исходного макета R5.2 для покадрового сравнения. Проверка на Mac предыдущего этапа не подтверждает распознавание всех названий в новой сборке. Публикация сайта и тег релиза в этот этап не входят.
