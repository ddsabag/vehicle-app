plugins {
    id("com.android.application")
}

// Firebase Analytics is switched on only when the project's google-services.json is present (added by CI from a secret)
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
    apply(plugin = "com.google.firebase.crashlytics")   // crash reports and the R8 mapping file are uploaded with the release build
}

android {
    namespace = "com.ddsabag.pratirechev"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.ddsabag.pratirechev"
        minSdk = 26
        targetSdk = 36
        versionCode = (project.findProperty("versionCode") as String?)?.toInt() ?: 1
        versionName = (project.findProperty("versionName") as String?) ?: "1.0"
    }

    buildTypes {
        release {
            // R8: shrinks and obfuscates the Java code (Play's DEX optimization score); the web page is minified separately
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        // The release build as the app guardian runs it on an emulator (app-guardian.yml): the same shrinking and the same minified page,
        // but debuggable, so its WebView can be driven, and signed with the debug key so it installs. Never uploaded anywhere.
        create("qa") {
            initWith(getByName("release"))
            isDebuggable = true
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += listOf("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // The web app at the repo root is the single source of the UI
    sourceSets["main"].assets.srcDirs("build/generated/webassets")
}

val copyWebApp by tasks.registering(Copy::class) {
    // release builds in CI minify the page first (.github/scripts/obfuscate.mjs); otherwise the source is used
    // a minified copy older than the source is a stale leftover of an earlier build: never ship it
    from(rootProject.file("build-web/index.html").takeIf { it.exists() && it.lastModified() >= rootProject.file("../index.html").lastModified() } ?: rootProject.file("../index.html"))
    from(rootProject.file("../market.json"))   // bundled copy, used when the site copy cannot be fetched
    from(rootProject.file("../modelstats.json"))
    from(rootProject.file("../models.json"))
    from(rootProject.file("../settlements.json"))   // the settlements list; the app reads the site copy first, so a weekly update needs no release
    from(rootProject.file("../service.bin"))   // the private service table, sealed at build time (seal-service.mjs)
    from(rootProject.file("../lib")) { into("lib") }   // libraries the page loads from its own origin (jsPDF)
    from(rootProject.file("../cars")) { into("cars") }   // the drawn cars and the list that says which car each is of; the app reads the site's list too, for those drawn later
    into(layout.buildDirectory.dir("generated/webassets"))
}
tasks.named("preBuild") { dependsOn(copyWebApp) }

dependencies {
    implementation("androidx.webkit:webkit:1.18.0")
    implementation("androidx.core:core:1.17.0")
    implementation("androidx.work:work-runtime:2.12.0")
    implementation("com.google.android.play:review:2.0.2")
    implementation("com.google.android.play:app-update:2.1.0")
    implementation("com.android.installreferrer:installreferrer:2.2")
    implementation("com.android.billingclient:billing:8.0.0")
    implementation("androidx.fragment:fragment:1.9.1")
    implementation("androidx.activity:activity:1.9.3")
    implementation(platform("com.google.firebase:firebase-bom:33.5.1"))
    implementation("com.google.firebase:firebase-analytics")
    implementation("com.google.firebase:firebase-crashlytics")
}
