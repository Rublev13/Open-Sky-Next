# Add one file to the packaged server without patching its pinned source.
set(OPENSKY_PARENT "${CMAKE_CURRENT_LIST_DIR}/parent.cpp")
cmake_language(DEFER DIRECTORY "${CMAKE_SOURCE_DIR}" CALL target_sources
  ${OPENSKY_TARGET} PRIVATE "${OPENSKY_PARENT}")

# MSVC 19.29 crashes (C1001) resolving the nested initializer-list overload
# in llama.cpp 1.2.0. Spell out the same vector on this compiler only. This
# checkout is private to the build and is deleted afterwards.
if(OPENSKY_TARGET STREQUAL "llama-server" AND MSVC_VERSION EQUAL 1929
   AND CMAKE_CURRENT_SOURCE_DIR STREQUAL CMAKE_SOURCE_DIR)
  set(PEG_HEADER "${CMAKE_SOURCE_DIR}/common/peg-parser.h")
  file(READ "${PEG_HEADER}" PEG_SOURCE)
  set(PEG_ORIGINAL "return through(content, { { delimiter } });")
  set(PEG_EXPLICIT "return through(content, std::vector<common_peg_until_branch>{common_peg_until_branch{delimiter}});")
  string(REPLACE "${PEG_ORIGINAL}" "${PEG_EXPLICIT}" PEG_FIXED "${PEG_SOURCE}")
  if(NOT PEG_FIXED STREQUAL PEG_SOURCE)
    file(WRITE "${PEG_HEADER}" "${PEG_FIXED}")
  endif()
endif()
