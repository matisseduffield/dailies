import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

android {
    namespace = "com.matisseduffield.ladder"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.matisseduffield.ladder"
        minSdk = 27
        targetSdk = 36
        // CI overrides these from the release tag (VERSION_NAME / VERSION_CODE
        // env) so the built APK's version always matches the tag it ships under
        // — a mismatch would make the app see itself as perpetually outdated.
        versionCode = (System.getenv("VERSION_CODE") ?: "10000").toInt()
        versionName = System.getenv("VERSION_NAME") ?: "1.0.0"
        // Continue with Google (GoogleSignIn.kt): our OAuth web client, which Google's ID
        // tokens are made out to (Google Cloud project telo-one). Not a secret. Empty: the app
        // offers email sign-in only.
        buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", "\"444826735044-u1nsuqr3l4gk21u8iqrjdevq1iftma5i.apps.googleusercontent.com\"")
    }

    // The hub and its games are the web pages in ../web, bundled as app assets so
    // the browser preview and the phone app always run the same file.
    sourceSets["main"].assets.srcDirs("../web")

    signingConfigs {
        create("release") {
            // Local builds: untracked keystore.properties next to the repo root.
            // CI: KEYSTORE_* environment variables fed from GitHub secrets.
            val propsFile = rootProject.file("keystore.properties")
            if (propsFile.exists()) {
                val props = Properties().apply { propsFile.inputStream().use { load(it) } }
                storeFile = rootProject.file(props.getProperty("storeFile"))
                storePassword = props.getProperty("storePassword")
                keyAlias = props.getProperty("keyAlias")
                keyPassword = props.getProperty("keyPassword")
            } else {
                val ksPath = System.getenv("KEYSTORE_PATH")
                if (ksPath != null) {
                    storeFile = File(ksPath)
                    storePassword = System.getenv("KEYSTORE_PASSWORD")
                    keyAlias = System.getenv("KEY_ALIAS")
                    keyPassword = System.getenv("KEY_PASSWORD")
                }
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            signingConfig = signingConfigs.getByName("release")
        }
    }

    // Two builds of the same app. Updates come only from the stores: "play"
    // (Google Play) asks Play for a newer version and opens the Play page;
    // "github" is no longer published and never updates itself.
    flavorDimensions += "dist"
    productFlavors {
        create("github") {
            dimension = "dist"
            // The page's own update card is off: the prompt is native and points to Play.
            buildConfigField("boolean", "SELF_UPDATER", "false")
        }
        create("play") {
            dimension = "dist"
            buildConfigField("boolean", "SELF_UPDATER", "false")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        buildConfig = true
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.webkit)
    implementation(libs.androidx.credentials)
    implementation(libs.androidx.credentials.play.services)
    implementation(libs.googleid)
    // Play builds: asks Google Play whether a newer version is out (the prompt then opens the Play page).
    "playImplementation"(libs.play.app.update)
    // Google Play's own review sheet, asked for by the page once Dailies is in real use (StoreReview.kt).
    implementation(libs.play.review)
    // Play's update library asks for an old Fragment, which breaks activity results.
    "playImplementation"(libs.androidx.fragment)
}
