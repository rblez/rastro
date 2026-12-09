plugins {
    kotlin("jvm")
}

kotlin { jvmToolchain(17) }

java { withSourcesJar() }

dependencies {
    testImplementation(kotlin("test"))
}

tasks.test { useJUnitPlatform() }
