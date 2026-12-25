plugins {
    id("com.android.application")
}

android {
    namespace = "com.attendflow.app"
    compileSdk = 37
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = "com.attendflow.app"
        minSdk = 24
        targetSdk = 36
        versionCode = 20307
        versionName = "2.3.7"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
