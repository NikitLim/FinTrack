pipeline {
  agent any
  environment { SERVICE_KEY = credentials('fintrack-ci-internal'); FT_PORT = '0'; COMPOSE_PROJECT_NAME = "fintrack-ci-${BUILD_NUMBER}" }
  stages {
    stage('Build') { steps { sh 'docker compose build' } }
    stage('Integration') { steps { sh 'docker compose up -d --wait mongo && docker compose run --rm --no-deps --entrypoint npm finance test' } }
    stage('Run') { steps { sh 'docker compose up -d --wait && docker compose exec -T gateway node services/probe.mjs' } }
  }
  post { always { sh 'docker compose down -v' } }
}


