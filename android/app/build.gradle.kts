plugins {
    id("com.android.application")
}

android {
    namespace = "io.github.noye01.kakeibo"
    compileSdk = 36

    defaultConfig {
        applicationId = "io.github.noye01.kakeibo"
        minSdk = 29
        targetSdk = 36
        versionCode = 18
        versionName = "0.6.10"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        // 決済アプリ以外で読み取りを許可するパッケージ。リリース版では常に空にする
        buildConfigField("String", "TEST_NOTICE_PACKAGE", "\"\"")
    }

    buildFeatures { buildConfig = true }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            // `adb shell cmd notification post` の送信元。実機テストで通知の読み取りを確認する
            buildConfigField("String", "TEST_NOTICE_PACKAGE", "\"com.android.shell\"")
        }
        release { isMinifyEnabled = false }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // 画面は `npm run build:android` の出力を同梱する
    sourceSets["main"].assets.srcDir("../../dist-android")
}

val webAssets = rootProject.file("../dist-android/index.html")
tasks.named("preBuild") {
    doFirst { check(webAssets.exists()) { "先に npm run build:android を実行してください" } }
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.core:core:1.16.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test:core:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
}
