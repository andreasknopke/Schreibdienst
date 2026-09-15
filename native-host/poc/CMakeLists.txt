cmake_minimum_required(VERSION 3.21)

# Eigenstaendiger Proof-of-Concept: UIAutomation-Lese-Faehigkeit der Ziel-Apps testen.
# Bewusst getrennt vom Haupt-Injektor, damit nichts am laufenden System aendert.
project(ui_probe LANGUAGES CXX)

add_executable(ui_probe ui_probe.cpp)
target_compile_features(ui_probe PRIVATE cxx_std_17)

# Console-Subsystem (wmain + stdout-Ausgabe), kein WIN32_EXECUTABLE.
target_link_libraries(ui_probe PRIVATE
    user32
    ole32              # CoInitialize / CoCreateInstance
    oleaut32           # BSTR / SafeArray
    uiautomationcore   # UIAutomation-COM-API
)

if (MSVC)
    target_compile_options(ui_probe PRIVATE /W4 /permissive-)
endif()
