# Inject only our executable into the pinned transcribe.cpp source tree.
set(OPENSKYNEXT_GIGAAM "${CMAKE_CURRENT_LIST_DIR}/gigaam.cpp")
cmake_language(DEFER CALL add_executable gigaam "${OPENSKYNEXT_GIGAAM}")
cmake_language(DEFER CALL target_link_libraries gigaam PRIVATE transcribe)
cmake_language(DEFER CALL target_compile_features gigaam PRIVATE cxx_std_17)
if(MSVC)
  add_compile_options(/utf-8 /guard:cf /GS)
  add_link_options(/DYNAMICBASE /NXCOMPAT /GUARD:CF /Brepro)
endif()
