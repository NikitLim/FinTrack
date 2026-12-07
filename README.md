# FinTrack — персональные финансы

Браузер работает с API Gateway. Auth отвечает за регистрацию и сессии, Finance — за финансовые книги. GraphQL SDL описывает чтение обзора, HTTP-команды изменяют счета, категории, операции и месячные лимиты. Данные хранятся в MongoDB.

## Локальный запуск

Требуются Node.js 24, npm и запущенная MongoDB 8 на 127.0.0.1:27017. Из корня проекта выполните:

    npm ci
    npm start

Откройте http://127.0.0.1:3000 и зарегистрируйтесь. Команда запускает отдельные процессы gateway, auth и finance. В IntelliJ IDEA с поддержкой npm можно использовать конфигурацию FinTrack или терминал. Переменная MONGO_URL задает адрес БД, DB_NAME — имя (по умолчанию fintrack). Денежные суммы API выражены целыми копейками. Исходная версия с SQLite доступна по коммиту f6a7406; импорт старого файла БД в MongoDB не реализован.

## Docker Compose

В PowerShell из каталога проекта:

    $env:SERVICE_KEY = [guid]::NewGuid().ToString('N')
    docker compose up -d --build --wait

Адрес по умолчанию http://127.0.0.1:3000. Можно задать FT_PORT до запуска. Три роли используют один образ. Четвертый контейнер mongo сохраняет данные в именованном томе. Остановка с сохранением данных: docker compose stop. Для внешнего размещения требуются отдельные настройки TLS, прав MongoDB и сетевой изоляции.

## Kubernetes и Jenkins

В локальном учебном кластере с провиженером томов сначала сделайте образ fintrack:assignment доступным на узлах. Для kind это команда kind load docker-image fintrack:assignment --name ИМЯ_КЛАСТЕРА. В выбранном учебном namespace создайте секрет и примените файлы:

    kubectl create secret generic fintrack-internal --from-literal=key=$env:SERVICE_KEY
    kubectl apply -f k8s
    kubectl rollout status deployment/ft-gateway
    kubectl port-forward service/ft-gateway 3000:3000

Манифесты описывают четыре Deployment, четыре Service и PVC. Открывайте порт после готовности всех четырёх компонентов. Jenkinsfile рассчитан на Linux-агента с Docker Compose и учетными данными Secret text fintrack-ci-internal. Этапы: Build, Integration, Run. CI использует собственное имя Compose-проекта и временный том.

## Проверка и контракт

    npm test

Тестам нужна доступная MongoDB. Набор создает отдельную случайно именованную БД и удаляет только ее. T01–T09 покрывают учетные записи, справочники, фильтр, бюджет, изоляцию, сохранность после перезапуска обработчиков и локальный p95 на 300 операциях. Протоколы и скриншоты находятся в evidence.

Схема GraphQL — services/schema.graphql. Пример запроса с действующей cookie:

    POST /graphql
    {"query":"{ overview { balance totals { income expense } } }"}

POST /api/register и /api/login принимают email и password. POST /api/logout закрывает сессию. POST /api/accounts, /api/categories, /api/operations создают записи. PUT и DELETE по адресу ресурса с числовым ID изменяют и удаляют их. Для /api/budgets ключ задают в теле полями month и category. GET /api/overview поддерживает фильтры from, to, account, category, kind и month.

## Структура

- public — представление и обработчики форм.
- services/gateway.mjs — HTTP-маршруты и GraphQL.
- services/auth.mjs — пароли scrypt и сессии с TTL.
- services/finance.mjs — модель финансовой книги, проверка версии при изменении.
- diagrams — UML, DFD, ER и размещение; FinTrack.drawio открывается в diagrams.net.
- k8s, compose.yaml, Dockerfile, Jenkinsfile — описание инфраструктуры.

Один документ MongoDB хранит книгу одного владельца. Подход ограничен максимальным размером BSON-документа. Сценарий испытаний — 300 операций одного владельца. Резервное копирование, миграция старых данных и эксплуатация под интернет-нагрузкой выходят за границы стенда.
