# PrivateCloud — natywny klient Android (MVP)

Natywna aplikacja Android (Kotlin + Jetpack Compose + Material 3 + WorkManager) zintegrowana z backendem REST PrivateCloud (`Drafts/prototype/backend`).

## Zaimplementowane funkcje

1. **Konfiguracja serwera i logowanie (JWT):**
   - Konfigurowalny adres bazowy serwera (domyślnie `http://10.0.2.2:8080` dla emulatora Androida; w sieci lokalnej np. `http://192.168.1.50:8080`).
   - Logowanie (`POST /api/auth/login`), walidacja sesji przy starcie (`GET /api/auth/me`) oraz wylogowanie.
2. **Przeglądanie, wyszukiwanie i wysyłanie plików:**
   - Lista plików z wyszukiwarką i filtrami kategorii (`all`, `image`, `video`, `document`, `other`) — `GET /api/files?q=...&category=...`.
   - Ręczne wysyłanie pliku przez SAF (`ActivityResultContracts.OpenDocument`) strumieniowo (`ContentResolverRequestBody`) do `POST /api/files/upload` (pole multipart `file`).
3. **Synchronizacja folderu w tle (`WorkManager` + `SyncWorker`):**
   - Wybór lokalnego folderu przez SAF (`ActivityResultContracts.OpenDocumentTree`) z utrwaleniem uprawnień odczytu (`takePersistableUriPermission`).
   - Cykliczna synchronizacja (co 15 min) z opcją ograniczenia wyłącznie do Wi-Fi (`NetworkType.UNMETERED`) oraz przycisk natychmiastowej synchronizacji (**„Synchronizuj teraz”**).
   - Lokalny rejestr deduplikacji (`SyncLedger`: klucz dokumentu + rozmiar + `lastModified`), dzięki któremu niezmienione pliki nie są ponownie wysyłane.
   - Raportowanie cyklu życia zadania na backendzie (`POST /api/sync/jobs`, `PATCH /api/sync/jobs/:id`) oraz podgląd zadań serwera (`GET /api/sync/jobs`).

## Wymagania do kompilacji

- **JDK 17**
- **Android SDK** (API 35 / `compileSdk = 35`, `minSdk = 26`) — najwygodniej przez **Android Studio** (Ladybug / Meerkat lub nowsze).

## Uruchomienie w Android Studio

1. Otwórz katalog `Drafts/prototype/android` jako projekt w Android Studio.
2. Poczekaj na synchronizację Gradle (Android Studio automatycznie pobierze zależności i skonfiguruje `local.properties` ze ścieżką do Android SDK).
3. Uruchom backend PrivateCloud (`Drafts/prototype/backend`, domyślnie port `8080`).
4. Kliknij **Run** na emulatorze lub fizycznym telefonie z włączonym debugowaniem USB.
   - Na emulatorze użyj adresu `http://10.0.2.2:8080`.
   - Na fizycznym telefonie w tej samej sieci Wi-Fi podaj IP komputera (np. `http://192.168.x.x:8080`) lub przekieruj port przez USB:
     ```bash
     adb reverse tcp:8080 tcp:8080
     ```
     i wtedy wpisz w aplikacji `http://127.0.0.1:8080`.

## Budowanie i testy z linii poleceń (CLI)

Upewnij się, że zmienna `ANDROID_HOME` (lub `local.properties` z `sdk.dir=...`) wskazuje na zainstalowane Android SDK:

```bash
cd Drafts/prototype/android

# Testy jednostkowe JUnit (SyncLedger, ServerUrlValidator, PrivateCloudApi + MockWebServer)
./gradlew testDebugUnitTest

# Budowa pakietu APK (debug)
./gradlew assembleDebug

# Instalacja na podłączonym telefonie / emulatorze
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

> **Gradle Wrapper:** Projekt zawiera gotowy `gradlew`, `gradlew.bat` oraz `gradle/wrapper/gradle-wrapper.jar` (Gradle `8.11.1`), więc nie wymaga globalnej instalacji Gradle.
